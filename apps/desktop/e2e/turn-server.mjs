// A minimal TURN server (RFC 8656: UDP and IPv4 only) for end-to-end checks of relayed sessions on
// computers without Docker. It checks the time-limited credentials the way coturn does.
// Not for production: use coturn there.
import { createHash, createHmac } from 'node:crypto';
import { createSocket } from 'node:dgram';

const REALM = 'e2e';
const NONCE = 'e2e-nonce';
const COOKIE = 0x2112a442;
const LIFETIME = 600;

const METHOD = { binding: 1, allocate: 3, refresh: 4, send: 6, data: 7, permission: 8, bind: 9 };
const ATTR = {
  username: 0x06,
  integrity: 0x08,
  error: 0x09,
  channel: 0x0c,
  lifetime: 0x0d,
  peer: 0x12,
  data: 0x13,
  realm: 0x14,
  nonce: 0x15,
  relayed: 0x16,
  mapped: 0x20,
};

function parse(message) {
  const attributes = new Map();
  let integrityAt = -1;
  for (let at = 20; at + 4 <= message.length;) {
    const type = message.readUInt16BE(at);
    const length = message.readUInt16BE(at + 2);
    if (type === ATTR.integrity) integrityAt = at;
    if (!attributes.has(type)) attributes.set(type, message.subarray(at + 4, at + 4 + length));
    at += 4 + length + ((4 - (length % 4)) % 4);
  }
  return { type: message.readUInt16BE(0), id: message.subarray(8, 20), attributes, integrityAt };
}

function attribute(type, value) {
  const header = Buffer.alloc(4);
  header.writeUInt16BE(type, 0);
  header.writeUInt16BE(value.length, 2);
  return Buffer.concat([header, value, Buffer.alloc((4 - (value.length % 4)) % 4)]);
}

function header(type, length, id) {
  const result = Buffer.alloc(20);
  result.writeUInt16BE(type, 0);
  result.writeUInt16BE(length, 2);
  result.writeUInt32BE(COOKIE, 4);
  id.copy(result, 8);
  return result;
}

const sign = (key, data) => createHmac('sha1', key).update(data).digest();

function build(type, id, attributes, key) {
  const body = Buffer.concat(attributes);
  if (!key) return Buffer.concat([header(type, body.length, id), body]);
  const signed = Buffer.concat([header(type, body.length + 24, id), body]);
  return Buffer.concat([signed, attribute(ATTR.integrity, sign(key, signed))]);
}

function encodeAddress({ address, port }) {
  const value = Buffer.alloc(8);
  value[1] = 1;
  value.writeUInt16BE(port ^ (COOKIE >>> 16), 2);
  const ip = Buffer.from(address.split('.').map(Number)).readUInt32BE();
  value.writeUInt32BE((ip ^ COOKIE) >>> 0, 4);
  return value;
}

function decodeAddress(value) {
  const ip = Buffer.alloc(4);
  ip.writeUInt32BE((value.readUInt32BE(4) ^ COOKIE) >>> 0);
  return { address: [...ip].join('.'), port: value.readUInt16BE(2) ^ (COOKIE >>> 16) };
}

function number(value) {
  const result = Buffer.alloc(4);
  result.writeUInt32BE(value);
  return result;
}

const listen = (address, port) =>
  new Promise((resolve, reject) => {
    const socket = createSocket('udp4');
    socket.once('error', reject);
    socket.bind(port, address, () => {
      socket.off('error', reject);
      socket.on('error', () => undefined);
      resolve(socket);
    });
  });

export async function startTurnServer({ address, port, secret }) {
  const server = await listen(address, port);
  /** By the address of the client. */
  const allocations = new Map();
  const stats = { relayedBytes: 0 };
  let closed = false;
  /** Drops every packet, as a network that has gone away. */
  let blocked = false;

  /** The key if the request is signed with a password made from our secret and not expired. */
  const authenticate = (message, { attributes, integrityAt }) => {
    const username = attributes.get(ATTR.username)?.toString();
    if (!username || integrityAt < 0 || Number(username.split(':')[0]) < Date.now() / 1000) {
      return null;
    }
    const password = createHmac('sha1', secret).update(username).digest('base64');
    const key = createHash('md5').update(`${username}:${REALM}:${password}`).digest();
    const signed = Buffer.from(message.subarray(0, integrityAt));
    signed.writeUInt16BE(integrityAt - 20 + 24, 2);
    return sign(key, signed).equals(attributes.get(ATTR.integrity)) ? key : null;
  };

  const relay = (allocation, peer, data) => {
    stats.relayedBytes += data.length;
    allocation.socket.send(data, peer.port, peer.address);
  };

  const allocate = async (client) => {
    const socket = await listen(address, 0);
    if (closed) {
      socket.close();
      return null;
    }
    const allocation = { socket, channels: new Map(), peers: new Map(), permissions: new Set() };
    socket.on('message', (data, from) => {
      if (blocked || !allocation.permissions.has(from.address)) return;
      stats.relayedBytes += data.length;
      const channel = allocation.peers.get(`${from.address}:${from.port}`);
      let packet;
      if (channel) {
        const head = Buffer.alloc(4);
        head.writeUInt16BE(channel, 0);
        head.writeUInt16BE(data.length, 2);
        packet = Buffer.concat([head, data]);
      } else {
        const attributes = [attribute(ATTR.peer, encodeAddress(from)), attribute(ATTR.data, data)];
        const id = createHash('md5').update(data).digest().subarray(0, 12);
        packet = build(METHOD.data | 0x10, id, attributes);
      }
      server.send(packet, client.port, client.address);
    });
    return allocation;
  };

  const onRequest = async (message, client, name) => {
    const request = parse(message);
    const { type, id, attributes } = request;
    const reply = (success, list, key) =>
      server.send(
        build(type | (success ? 0x100 : 0x110), id, list, key),
        client.port,
        client.address,
      );
    if (type === METHOD.binding)
      return reply(true, [attribute(ATTR.mapped, encodeAddress(client))]);

    const allocation = allocations.get(name);
    if (type === (METHOD.send | 0x10)) {
      const peer = decodeAddress(attributes.get(ATTR.peer));
      if (allocation?.permissions.has(peer.address)) {
        relay(allocation, peer, attributes.get(ATTR.data));
      }
      return;
    }

    const key = authenticate(message, request);
    if (!key) {
      return reply(false, [
        attribute(
          ATTR.error,
          Buffer.concat([Buffer.from([0, 0, 4, 1]), Buffer.from('Unauthorized')]),
        ),
        attribute(ATTR.realm, Buffer.from(REALM)),
        attribute(ATTR.nonce, Buffer.from(NONCE)),
      ]);
    }
    const lifetime = attribute(ATTR.lifetime, number(LIFETIME));
    switch (type) {
      case METHOD.allocate: {
        const created = allocation ?? (await allocate(client));
        if (!created) return;
        allocations.set(name, created);
        reply(
          true,
          [
            attribute(ATTR.relayed, encodeAddress(created.socket.address())),
            attribute(ATTR.mapped, encodeAddress(client)),
            lifetime,
          ],
          key,
        );
        break;
      }
      case METHOD.refresh:
        if (attributes.get(ATTR.lifetime)?.readUInt32BE() === 0) {
          allocation?.socket.close();
          allocations.delete(name);
        }
        reply(true, [lifetime], key);
        break;
      case METHOD.permission:
        allocation?.permissions.add(decodeAddress(attributes.get(ATTR.peer)).address);
        reply(true, [], key);
        break;
      case METHOD.bind: {
        const peer = decodeAddress(attributes.get(ATTR.peer));
        const channel = attributes.get(ATTR.channel).readUInt16BE();
        allocation?.permissions.add(peer.address);
        allocation?.channels.set(channel, peer);
        allocation?.peers.set(`${peer.address}:${peer.port}`, channel);
        reply(true, [], key);
        break;
      }
    }
  };

  server.on('message', (message, client) => {
    if (blocked || message.length < 4) return;
    const name = `${client.address}:${client.port}`;
    const first = message.readUInt16BE(0);
    if (first >= 0x4000) {
      const allocation = allocations.get(name);
      const peer = allocation?.channels.get(first);
      if (peer) relay(allocation, peer, message.subarray(4, 4 + message.readUInt16BE(2)));
    } else if (message.length >= 20 && message.readUInt32BE(4) === COOKIE) {
      onRequest(message, client, name).catch((err) => console.error('TURN', err));
    }
  });

  return {
    stats,
    block(on) {
      blocked = on;
    },
    close() {
      closed = true;
      for (const { socket } of allocations.values()) socket.close();
      server.close();
    },
  };
}
