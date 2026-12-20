#!/usr/bin/env bash
# Starts coturn with the production config and relays data through it with credentials issued by our
# server code. Linux only (host network). Needs the image `remote-desk-server:ci`.
set -euo pipefail
cd "$(dirname "$0")"

secret='check-turn-secret-0123456789'
image="$(grep -o 'coturn/coturn:[^ ]*' docker-compose.yml)"
ip="$(hostname -I | awk '{print $1}')"

# The test has no public address, so this one private address is allowed on top of the config.
docker run -d --rm --name check-turn --network host \
  -v "$PWD/coturn/turnserver.conf:/etc/coturn/turnserver.conf:ro" "$image" \
  -c /etc/coturn/turnserver.conf --realm=check.local "--static-auth-secret=$secret" \
  "--listening-ip=$ip" "--relay-ip=$ip" "--allowed-peer-ip=$ip" >/dev/null
trap 'docker logs check-turn 2>&1 | tail -40; docker stop check-turn >/dev/null' EXIT
sleep 3

credentials="$(docker run --rm remote-desk-server:ci node -e "
  import('/app/dist/ice-servers.js').then(({ createIceServers }) => {
    const turn = { urls: ['turn:x:3478'], secret: '$secret' };
    const [server] = createIceServers(turn, 'check');
    console.log(server.username, server.credential);
  })")"
read -r username credential <<<"$credentials"

# -y: two clients that exchange data through their relays, like two apps.
client() {
  docker run --rm --network host --entrypoint turnutils_uclient "$image" \
    -y -n 20 -m 1 -p 3478 -u "$username" -w "$1" "$ip" 2>&1 || true
}

output="$(client "$credential")"
echo "$output" | tail -8
if ! grep -Eq 'tot_recv_msgs=[1-9]' <<<"$output"; then
  echo 'FAILED: nothing came back through the relay'
  exit 1
fi
if grep -Eq 'tot_recv_msgs=[1-9]' <<<"$(client wrong-password)"; then
  echo 'FAILED: coturn accepts a wrong password'
  exit 1
fi
echo 'OK: coturn accepts the credentials of our server and refuses wrong ones'
