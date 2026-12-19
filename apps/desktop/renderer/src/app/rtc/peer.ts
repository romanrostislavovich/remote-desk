import {
  CONTROL_CHANNEL,
  ControlMessageSchema,
  type AuthOk,
  type ControlMessage,
  type IceServer,
  type RtcMessage,
} from '@remote-desk/protocol';

/** Enough for sharp text at 1080p–1440p; WebRTC goes lower on its own when the network is slow. */
const MAX_VIDEO_BITRATE = 8_000_000;

export interface PeerOptions {
  sessionId: string;
  iceServers: IceServer[];
  send: (message: RtcMessage) => void;
  /** The connection could not be established or broke for good. */
  onFailed: () => void;
}

/** What both sides have in common: ICE, ordered processing of signals, failure detection. */
abstract class Peer {
  protected readonly pc: RTCPeerConnection;
  private closed = false;
  // Signals are applied strictly one after another: ICE candidates need the description first.
  private queue: Promise<void> = Promise.resolve();

  constructor(protected readonly options: PeerOptions) {
    this.pc = new RTCPeerConnection({ iceServers: options.iceServers });
    this.pc.addEventListener('icecandidate', ({ candidate }) => {
      if (!candidate) return;
      options.send({
        type: 'rtc.ice',
        sessionId: options.sessionId,
        candidate: {
          candidate: candidate.candidate,
          sdpMid: candidate.sdpMid,
          sdpMLineIndex: candidate.sdpMLineIndex,
          usernameFragment: candidate.usernameFragment,
        },
      });
    });
    this.pc.addEventListener('connectionstatechange', () => {
      if (this.pc.connectionState === 'failed') this.fail();
    });
  }

  handleSignal(message: RtcMessage): void {
    this.enqueue(() =>
      message.type === 'rtc.ice'
        ? this.pc.addIceCandidate(message.candidate)
        : this.onDescription(message),
    );
  }

  close(): void {
    this.closed = true;
    this.pc.close();
  }

  protected abstract onDescription(message: RtcMessage & { sdp: string }): Promise<void>;

  protected enqueue(task: () => Promise<void>): void {
    this.queue = this.queue
      .then(() => (this.closed ? undefined : task()))
      .catch((err: unknown) => {
        console.error('Negotiation failed', err);
        this.fail();
      });
  }

  private fail(): void {
    if (this.closed) return;
    this.options.onFailed();
  }
}

function sendControl(channel: RTCDataChannel, message: ControlMessage): void {
  channel.send(JSON.stringify(message));
}

/** Teacher side: makes the offer and receives the screen. */
export class TeacherPeer extends Peer {
  constructor(
    options: PeerOptions & {
      onControl: (message: ControlMessage) => void;
      onTrack: (stream: MediaStream) => void;
    },
  ) {
    super(options);
    const channel = this.pc.createDataChannel(CONTROL_CHANNEL);
    channel.addEventListener('message', (event) => {
      const message = parseControl(event.data);
      if (message) options.onControl(message);
    });
    this.pc.addTransceiver('video', { direction: 'recvonly' });
    this.pc.addEventListener('track', ({ track }) => options.onTrack(new MediaStream([track])));

    this.enqueue(async () => {
      await this.pc.setLocalDescription();
      options.send({
        type: 'rtc.offer',
        sessionId: options.sessionId,
        sdp: this.pc.localDescription!.sdp,
      });
    });
  }

  protected override async onDescription(message: RtcMessage & { sdp: string }): Promise<void> {
    await this.pc.setRemoteDescription({ type: 'answer', sdp: message.sdp });
  }
}

/**
 * Student side: answers the offer. The connection is set up before the student decides, but the
 * video sender stays empty until `share()` is called after consent.
 */
export class StudentPeer extends Peer {
  private channel: RTCDataChannel | null = null;
  private sender: RTCRtpSender | null = null;
  private pending: { track: MediaStreamTrack; auth: AuthOk } | null = null;

  constructor(options: PeerOptions) {
    super(options);
    this.pc.addEventListener('datachannel', ({ channel }) => {
      if (channel.label !== CONTROL_CHANNEL) return channel.close();
      const onOpen = (): void => {
        this.channel = channel;
        if (!this.pending) sendControl(channel, { type: 'auth.pending-consent' });
        this.startSharing();
      };
      if (channel.readyState === 'open') onOpen();
      else channel.addEventListener('open', onOpen);
    });
  }

  /** Call only after consent: announces it and then starts sending the track. */
  share(track: MediaStreamTrack, auth: AuthOk): void {
    this.pending = { track, auth };
    this.startSharing();
  }

  protected override async onDescription(message: RtcMessage & { sdp: string }): Promise<void> {
    await this.pc.setRemoteDescription({ type: 'offer', sdp: message.sdp });
    const transceiver = this.pc.getTransceivers().find((t) => t.receiver.track.kind === 'video');
    if (!transceiver) throw new Error('The offer has no video');
    transceiver.direction = 'sendonly';
    this.sender = transceiver.sender;
    await this.pc.setLocalDescription();
    this.options.send({
      type: 'rtc.answer',
      sessionId: this.options.sessionId,
      sdp: this.pc.localDescription!.sdp,
    });
  }

  private startSharing(): void {
    const { channel, sender, pending } = this;
    if (!channel || !sender || !pending) return;
    this.pending = null;
    sendControl(channel, pending.auth);
    this.enqueue(async () => {
      await sender.replaceTrack(pending.track);
      const parameters = sender.getParameters();
      // Text must stay readable: on a slow network lower the frame rate, not the resolution.
      parameters.degradationPreference = 'maintain-resolution';
      for (const encoding of parameters.encodings) encoding.maxBitrate = MAX_VIDEO_BITRATE;
      await sender.setParameters(parameters);
    });
  }
}

function parseControl(data: unknown): ControlMessage | null {
  if (typeof data !== 'string') return null;
  try {
    return ControlMessageSchema.parse(JSON.parse(data));
  } catch {
    console.warn('Ignored an unknown control message');
    return null;
  }
}
