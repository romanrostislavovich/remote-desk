import {
  CONTROL_CHANNEL,
  ControlMessageSchema,
  FILES_CHANNEL,
  INPUT_KEYS_CHANNEL,
  INPUT_POINTER_CHANNEL,
  KeysChannelEventSchema,
  PointerMoveSchema,
  type AuthOk,
  type ControlMessage,
  type IceServer,
  type InputEvent,
  type RtcMessage,
  type ScreenInfo,
  type VideoQuality,
} from '@remote-desk/protocol';
import type { ScreensState } from '../../../../shared/api';

/** Enough for sharp text at 1080p–1440p; WebRTC goes lower on its own when the network is slow. */
const MAX_VIDEO_BITRATE = 8_000_000;
/** What WebRTC gives up first when the network is slow, and the most frames a second. */
const VIDEO_QUALITY: Record<VideoQuality, { prefer: RTCDegradationPreference; fps: number }> = {
  auto: { prefer: 'maintain-resolution', fps: 30 },
  sharp: { prefer: 'maintain-resolution', fps: 10 },
  smooth: { prefer: 'maintain-framerate', fps: 30 },
};
/** With more than this waiting, a new pointer position is skipped instead of adding to the lag. */
const MAX_POINTER_BACKLOG = 16 * 1024;

export interface PeerOptions {
  sessionId: string;
  iceServers: IceServer[];
  relayOnly: boolean;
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
    this.pc = new RTCPeerConnection({
      iceServers: options.iceServers,
      iceTransportPolicy: options.relayOnly ? 'relay' : 'all',
    });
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

function sendControl(channel: RTCDataChannel | null, message: ControlMessage): void {
  if (channel?.readyState === 'open') channel.send(JSON.stringify(message));
}

function screensList(screens: ScreenInfo[], activeId: string | null): ControlMessage {
  if (activeId === null) throw new Error('No monitor is shared');
  return { type: 'screens.list', screens, activeId };
}

/** Teacher side: makes the offer and receives the screen. */
export class TeacherPeer extends Peer {
  private readonly control: RTCDataChannel;
  private readonly pointer: RTCDataChannel;
  private readonly keys: RTCDataChannel;
  readonly files: RTCDataChannel;

  constructor(
    options: PeerOptions & {
      /** The `control` channel is ready: time to send the password. */
      onOpen: () => void;
      onControl: (message: ControlMessage) => void;
      onTrack: (stream: MediaStream) => void;
    },
  ) {
    super(options);
    this.control = this.pc.createDataChannel(CONTROL_CHANNEL);
    this.control.addEventListener('open', () => options.onOpen());
    this.control.addEventListener('message', (event) => {
      const message = parse(ControlMessageSchema, event.data);
      if (message) options.onControl(message);
    });
    this.pointer = this.pc.createDataChannel(INPUT_POINTER_CHANNEL, {
      ordered: false,
      maxRetransmits: 0,
    });
    this.keys = this.pc.createDataChannel(INPUT_KEYS_CHANNEL);
    this.files = this.pc.createDataChannel(FILES_CHANNEL);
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

  send(message: ControlMessage): void {
    sendControl(this.control, message);
  }

  sendInput(event: InputEvent): void {
    const isMove = event.t === 'pm';
    const channel = isMove ? this.pointer : this.keys;
    if (channel.readyState !== 'open') return;
    if (isMove && channel.bufferedAmount > MAX_POINTER_BACKLOG) return;
    channel.send(JSON.stringify(event));
  }

  /** For the connection statistics. */
  getStats(): Promise<RTCStatsReport> {
    return this.pc.getStats();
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
  private pending: { track: MediaStreamTrack; screens: ScreensState; auth: AuthOk } | null = null;
  private quality: VideoQuality = 'auto';
  private sharing = false;

  constructor(
    options: PeerOptions & {
      /** Messages of the teacher. Not filtered here: the main process checks the permissions. */
      onControl: (message: ControlMessage) => void;
      onFiles: (channel: RTCDataChannel) => void;
      /** Not filtered here: the main process checks the permission for every event. */
      onInput: (event: InputEvent) => void;
    },
  ) {
    super(options);
    this.pc.addEventListener('datachannel', ({ channel }) => {
      const listen = (onMessage: (data: unknown) => void): void =>
        channel.addEventListener('message', (event) => onMessage(event.data));
      if (channel.label === INPUT_POINTER_CHANNEL || channel.label === INPUT_KEYS_CHANNEL) {
        const schema =
          channel.label === INPUT_POINTER_CHANNEL ? PointerMoveSchema : KeysChannelEventSchema;
        listen((data) => {
          const event = parse<InputEvent>(schema, data);
          if (event) options.onInput(event);
        });
        return;
      }
      if (channel.label === FILES_CHANNEL) return options.onFiles(channel);
      if (channel.label !== CONTROL_CHANNEL) return channel.close();
      listen((data) => {
        const message = parse(ControlMessageSchema, data);
        if (message) options.onControl(message);
      });
      const onOpen = (): void => {
        this.channel = channel;
        this.startSharing();
      };
      if (channel.readyState === 'open') onOpen();
      else channel.addEventListener('open', onOpen);
    });
  }

  /** Call only after consent: announces it and then starts sending the track. */
  share(track: MediaStreamTrack, screens: ScreensState, auth: AuthOk): void {
    this.pending = { track, screens, auth };
    this.startSharing();
  }

  /** Another monitor (`track`) or only another list of monitors (null). */
  update(track: MediaStreamTrack | null, screens: ScreensState): void {
    if (this.pending) {
      if (track) this.pending.track.stop();
      this.pending = { ...this.pending, track: track ?? this.pending.track, screens };
      return;
    }
    this.enqueue(async () => {
      const previous = this.sender?.track;
      if (track) {
        await this.sender?.replaceTrack(track);
        previous?.stop();
      }
      // After the picture: from now on the teacher's clicks are meant for this monitor.
      sendControl(this.channel, screensList(screens.screens, screens.activeId));
    });
  }

  send(message: ControlMessage): void {
    sendControl(this.channel, message);
  }

  /** The teacher's choice: applied now, or when the video starts. */
  setQuality(quality: VideoQuality): void {
    this.quality = quality;
    const { sender } = this;
    if (sender && this.sharing) this.enqueue(() => this.applyQuality(sender));
  }

  override close(): void {
    this.pending?.track.stop();
    this.sender?.track?.stop();
    super.close();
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
      await this.applyQuality(sender);
      this.sharing = true;
      const { screens, activeId } = pending.screens;
      sendControl(channel, screensList(screens, activeId));
    });
  }

  private async applyQuality(sender: RTCRtpSender): Promise<void> {
    const { prefer, fps } = VIDEO_QUALITY[this.quality];
    const parameters = sender.getParameters();
    parameters.degradationPreference = prefer;
    for (const encoding of parameters.encodings) {
      encoding.maxBitrate = MAX_VIDEO_BITRATE;
      encoding.maxFramerate = fps;
    }
    await sender.setParameters(parameters);
  }
}

function parse<T>(schema: { parse(value: unknown): T }, data: unknown): T | null {
  if (typeof data !== 'string') return null;
  try {
    return schema.parse(JSON.parse(data));
  } catch {
    console.warn('Ignored an unknown data channel message');
    return null;
  }
}
