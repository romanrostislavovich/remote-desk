import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  SESSION_RECOVERY_MS,
  type ClientMessage,
  type ScreenInfo,
  type ServerMessage,
} from '@remote-desk/protocol';
import { OneTimePassword } from '../main/one-time-password';
import { CONSENT_TIMEOUT_MS, OTP_TIMEOUT_MS, SessionManager } from '../main/session-manager';
import type { Consent, SessionEvent } from '../shared/api';

const ID = '6f1c0f0e-7a53-4d0a-9d0e-0f6b1f2a3c4d';
const OTHER_ID = '7f1c0f0e-7a53-4d0a-9d0e-0f6b1f2a3c4d';
const TOKEN = 'T'.repeat(43);

const LEFT: ScreenInfo = {
  id: '10',
  number: 1,
  label: 'Left',
  width: 1280,
  height: 1024,
  primary: false,
};
const MAIN: ScreenInfo = { ...LEFT, id: '20', number: 2, label: 'Main', primary: true };
const RIGHT: ScreenInfo = { ...LEFT, id: '30', number: 3, label: 'Right' };

const VIEW: Consent = { access: 'view-only', screenIds: [MAIN.id], windowsPrompts: false };
const CONTROL: Consent = { access: 'control', screenIds: [MAIN.id], windowsPrompts: false };

function setup() {
  const sent: ClientMessage[] = [];
  const events: SessionEvent[] = [];
  const indicators = {
    prepare: vi.fn(),
    show: vi.fn(async () => undefined as void),
    setMode: vi.fn(),
    setReconnecting: vi.fn(),
    showPointer: vi.fn(),
    setScreen: vi.fn(),
    hide: vi.fn(),
  };
  const setAttention = vi.fn();
  const connection = { online: true };
  const native = { available: true };
  const releaseInput = vi.fn();
  const sharingEnded = vi.fn();
  const displays = { list: [LEFT, MAIN, RIGHT] };
  const otp = new OneTimePassword(() => undefined);
  const manager = new SessionManager({
    send: (message) => {
      if (connection.online) sent.push(message);
      return connection.online;
    },
    emit: (event) => events.push(event),
    indicators,
    setAttention,
    canControl: () => native.available,
    releaseInput,
    sharingEnded,
    otp,
    relayOnly: false,
    listScreens: () => displays.list,
  });
  const connecting = (): void =>
    manager.handle({ type: 'session.incoming', sessionId: ID, teacherName: 'Anna' });
  /** The teacher has also entered the right password. */
  const incoming = (): void => {
    connecting();
    expect(manager.checkOtp(otp.value)).toEqual({ ok: true });
  };
  return {
    manager,
    sent,
    events,
    indicators,
    setAttention,
    connection,
    native,
    releaseInput,
    sharingEnded,
    displays,
    otp,
    connecting,
    incoming,
  };
}

beforeEach(() => void vi.useFakeTimers());
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe('one-time password', () => {
  const wrong = '222222';

  it('does not ask the student before the right password', async () => {
    const { manager, events, setAttention, connecting, otp } = setup();
    connecting();
    expect(events).toEqual([{ type: 'incoming', teacherName: 'Anna' }]);
    expect(await manager.respond(CONTROL)).toBeNull();
    expect(manager.checkOtp(wrong)).toEqual({ ok: false, attemptsLeft: 2 });
    expect(await manager.respond(CONTROL)).toBeNull();
    expect(setAttention).not.toHaveBeenCalled();
    expect(manager.captureAllowed).toBe(false);

    expect(manager.checkOtp(otp.value)).toEqual({ ok: true });
    expect(setAttention).toHaveBeenCalledWith(true);
    expect(events.at(-1)).toMatchObject({ type: 'consent' });
    expect(manager.checkOtp(otp.value)).toBeNull();
    expect(await manager.respond(CONTROL)).not.toBeNull();
  });

  it('ends the session and changes the password after three wrong attempts', () => {
    const { manager, sent, connecting, otp } = setup();
    const first = otp.value;
    connecting();
    manager.checkOtp(wrong);
    manager.checkOtp(wrong);
    expect(manager.checkOtp(wrong)).toEqual({ ok: false, attemptsLeft: 0 });
    expect(sent).toEqual([{ type: 'session.end', sessionId: ID, reason: 'too-many-attempts' }]);
    expect(otp.value).not.toBe(first);
    expect(manager.checkOtp(otp.value)).toBeNull();
  });

  it('does not give new attempts for connecting again', () => {
    const { manager, connecting } = setup();
    for (const attemptsLeft of [2, 1, 0]) {
      connecting();
      expect(manager.checkOtp(wrong)).toEqual({ ok: false, attemptsLeft });
      manager.handle({ type: 'session.end', sessionId: ID, reason: 'teacher-ended' });
    }
  });

  it('is replaced once it has been used, and stays if it has not', () => {
    const { manager, connecting, incoming, otp } = setup();
    const first = otp.value;
    connecting();
    manager.connectionLost(false);
    expect(otp.value).toBe(first);
    incoming();
    manager.connectionLost(false);
    expect(otp.value).not.toBe(first);
  });

  it('gives up when nobody enters it', () => {
    const { events, connecting } = setup();
    connecting();
    vi.advanceTimersByTime(OTP_TIMEOUT_MS);
    expect(events.at(-1)).toEqual({ type: 'ended', reason: 'otp-timeout' });
  });
});

describe('student session', () => {
  it('allows capture only after consent and with the indicators on screen', async () => {
    const { manager, indicators, incoming } = setup();
    let shown = (): void => undefined;
    indicators.show.mockReturnValue(new Promise<void>((resolve) => (shown = resolve)));

    expect(manager.captureAllowed).toBe(false);
    incoming();
    expect(indicators.prepare).toHaveBeenCalledWith('Anna');
    expect(manager.captureAllowed).toBe(false);

    const accepted = manager.respond(VIEW);
    expect(manager.captureAllowed).toBe(false);
    shown();
    expect(await accepted).toMatchObject({ access: 'view-only' });
    expect(manager.captureAllowed).toBe(true);
  });

  it('refuses the session if the indicators cannot be shown', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const { manager, sent, indicators, incoming } = setup();
    indicators.show.mockRejectedValue(new Error('no window'));
    incoming();
    expect(await manager.respond(VIEW)).toBeNull();
    expect(manager.captureAllowed).toBe(false);
    expect(sent).toEqual([
      { type: 'session.end', sessionId: ID, reason: 'capture-failed', detail: 'indicators' },
    ]);
  });

  it('tells both sides why the capture failed', async () => {
    const { manager, sent, events, incoming } = setup();
    incoming();
    await manager.respond(VIEW);
    manager.end('capture-failed', 'monitor-not-found');
    const failure = { reason: 'capture-failed', detail: 'monitor-not-found' };
    expect(sent.at(-1)).toEqual({ type: 'session.end', sessionId: ID, ...failure });
    expect(events.at(-1)).toEqual({ type: 'ended', ...failure });
  });

  it('does not activate a session that ended while the indicators were loading', async () => {
    const { manager, indicators, incoming } = setup();
    let shown = (): void => undefined;
    indicators.show.mockReturnValue(new Promise<void>((resolve) => (shown = resolve)));
    incoming();
    const accepted = manager.respond(VIEW);
    manager.handle({ type: 'session.end', sessionId: ID, reason: 'teacher-ended' });
    shown();
    expect(await accepted).toBeNull();
    expect(manager.captureAllowed).toBe(false);
    expect(indicators.hide).toHaveBeenCalled();
  });

  it('declines', async () => {
    const { manager, sent, events, indicators, setAttention, incoming } = setup();
    incoming();
    expect(await manager.respond(null)).toBeNull();
    expect(sent).toEqual([{ type: 'session.end', sessionId: ID, reason: 'declined' }]);
    expect(events.at(-1)).toEqual({ type: 'ended', reason: 'declined' });
    expect(indicators.show).not.toHaveBeenCalled();
    expect(setAttention).toHaveBeenLastCalledWith(false);
  });

  it('gives up when nobody answers, but not after consent', async () => {
    const first = setup();
    first.incoming();
    vi.advanceTimersByTime(CONSENT_TIMEOUT_MS);
    expect(first.events.at(-1)).toEqual({ type: 'ended', reason: 'consent-timeout' });

    const second = setup();
    second.incoming();
    await second.manager.respond(VIEW);
    vi.advanceTimersByTime(CONSENT_TIMEOUT_MS * 2);
    expect(second.manager.captureAllowed).toBe(true);
  });

  it.each([
    ['stop()', (m: SessionManager) => m.stop(), 'student-ended'],
    ['a lost connection', (m: SessionManager) => m.connectionLost(false), 'peer-disconnected'],
  ])('revokes capture and hides the indicators after %s', async (_name, end, reason) => {
    const { manager, events, indicators, incoming } = setup();
    incoming();
    await manager.respond(VIEW);
    end(manager);
    expect(manager.captureAllowed).toBe(false);
    expect(indicators.hide).toHaveBeenCalled();
    expect(events.at(-1)).toEqual({ type: 'ended', reason });
  });

  it('stop() while the request is pending declines it', () => {
    const { manager, events, incoming } = setup();
    incoming();
    manager.stop();
    expect(events.at(-1)).toEqual({ type: 'ended', reason: 'declined' });
  });

  it('cannot respond without a request', async () => {
    const { manager, indicators } = setup();
    expect(await manager.respond(VIEW)).toBeNull();
    expect(indicators.show).not.toHaveBeenCalled();
  });

  it('ignores messages of other sessions', async () => {
    const { manager, sent, events, incoming } = setup();
    incoming();
    await manager.respond(VIEW);
    const count = events.length;
    manager.handle({ type: 'session.end', sessionId: OTHER_ID, reason: 'teacher-ended' });
    manager.handle({ type: 'rtc.offer', sessionId: OTHER_ID, sdp: 'x' });
    manager.signal({ type: 'rtc.answer', sessionId: OTHER_ID, sdp: 'x' });
    expect(events).toHaveLength(count);
    expect(sent).toEqual([]);
    expect(manager.captureAllowed).toBe(true);
  });
});

describe('control', () => {
  it('needs the consent of the student', async () => {
    const { manager, indicators, incoming } = setup();
    incoming();
    expect(manager.inputAllowed).toBe(false);
    expect(await manager.respond(VIEW)).toMatchObject({ access: 'view-only' });
    expect(indicators.show).toHaveBeenCalledWith('view-only', MAIN.id);
    expect(manager.inputAllowed).toBe(false);
    // The teacher cannot turn it on alone.
    manager.setMode('control');
    expect(manager.inputAllowed).toBe(false);
    expect(indicators.setMode).not.toHaveBeenCalled();
  });

  it('starts with control and follows the mode of the teacher', async () => {
    const { manager, indicators, releaseInput, incoming } = setup();
    incoming();
    manager.setMode('control'); // too early
    expect(await manager.respond(CONTROL)).toMatchObject({ access: 'control' });
    expect(indicators.show).toHaveBeenCalledWith('control', MAIN.id);
    expect(manager.inputAllowed).toBe(true);
    expect(releaseInput).not.toHaveBeenCalled();

    manager.setMode('view-only');
    expect(manager.inputAllowed).toBe(false);
    expect(releaseInput).toHaveBeenCalledOnce();
    expect(indicators.setMode).toHaveBeenLastCalledWith('view-only');
    manager.setMode('control');
    expect(manager.inputAllowed).toBe(true);
  });

  it('is not allowed before the indicators are visible', async () => {
    const { manager, indicators, incoming } = setup();
    let shown = (): void => undefined;
    indicators.show.mockReturnValue(new Promise<void>((resolve) => (shown = resolve)));
    incoming();
    const accepted = manager.respond(CONTROL);
    expect(manager.inputAllowed).toBe(false);
    shown();
    await accepted;
    expect(manager.inputAllowed).toBe(true);
  });

  it('ends together with the session', async () => {
    const { manager, releaseInput, incoming } = setup();
    incoming();
    await manager.respond(CONTROL);
    manager.stop();
    expect(manager.inputAllowed).toBe(false);
    expect(releaseInput).toHaveBeenCalled();
  });

  it('falls back to viewing when input cannot be applied here', async () => {
    const { manager, native, incoming } = setup();
    native.available = false;
    incoming();
    expect(await manager.respond(CONTROL)).toMatchObject({ access: 'view-only' });
    expect(manager.inputAllowed).toBe(false);
  });
});

describe('pointer', () => {
  const laser = { type: 'pointer.laser', screenId: MAIN.id, x: 0.5, y: 0.5 } as const;

  it('is shown only while the teacher controls, on the monitor in the picture', async () => {
    const { manager, indicators, incoming } = setup();
    manager.showPointer(laser);
    incoming();
    manager.showPointer(laser);
    expect(indicators.showPointer).not.toHaveBeenCalled();
    await manager.respond({ ...CONTROL, screenIds: [MAIN.id, RIGHT.id] });
    manager.showPointer(laser);
    manager.showPointer({ ...laser, screenId: RIGHT.id });
    expect(indicators.showPointer).toHaveBeenCalledTimes(1);
    manager.setMode('view-only');
    manager.showPointer(laser);
    expect(indicators.showPointer).toHaveBeenCalledTimes(1);
  });

  it('is not shown when the student allowed viewing only', async () => {
    const { manager, indicators, incoming } = setup();
    incoming();
    await manager.respond(VIEW);
    manager.showPointer(laser);
    manager.showPointer({ type: 'pointer.hide' });
    expect(indicators.showPointer).not.toHaveBeenCalled();
  });
});

describe('files and clipboard', () => {
  it('are shared only while the teacher controls', async () => {
    const { manager, sharingEnded, incoming } = setup();
    incoming();
    expect(manager.sharingAllowed).toBe(false);
    await manager.respond(CONTROL);
    expect(manager.sharingAllowed).toBe(true);
    manager.setMode('view-only');
    expect(manager.sharingAllowed).toBe(false);
    expect(sharingEnded).toHaveBeenCalledOnce();
    manager.setMode('control');
    expect(manager.sharingAllowed).toBe(true);
    manager.stop();
    expect(manager.sharingAllowed).toBe(false);
    expect(sharingEnded).toHaveBeenCalledTimes(2);
  });

  it('are not shared when the student allows viewing only', async () => {
    const { manager, incoming } = setup();
    incoming();
    await manager.respond(VIEW);
    manager.setMode('control');
    expect(manager.sharingAllowed).toBe(false);
  });

  it('are available to the teacher during a session', () => {
    const { manager } = setup();
    manager.request('123456789');
    expect(manager.sharingAllowed).toBe(false);
    manager.handle({ type: 'session.ready', sessionId: ID, iceServers: [], resumeToken: TOKEN });
    expect(manager.sharingAllowed).toBe(true);
    manager.stop();
    expect(manager.sharingAllowed).toBe(false);
  });
});

describe('monitors', () => {
  const both = { access: 'control', screenIds: [LEFT.id, MAIN.id], windowsPrompts: false } as const;
  const consent = (): Consent => ({ ...both, screenIds: [...both.screenIds] });

  it('offers all monitors and starts with the main one', async () => {
    const { manager, events, incoming } = setup();
    incoming();
    expect(events.at(-1)).toMatchObject({ type: 'consent', screens: [LEFT, MAIN, RIGHT] });
    expect(manager.visibleScreens).toEqual([]);
    expect(manager.activeScreenId).toBeNull();
    expect(await manager.respond(consent())).toEqual({
      access: 'control',
      screens: [LEFT, MAIN],
      activeId: MAIN.id,
    });
    expect(manager.activeScreenId).toBe(MAIN.id);
  });

  it('starts with the first allowed one if the main one is not allowed', async () => {
    const { manager, incoming } = setup();
    incoming();
    await manager.respond({ access: 'view-only', screenIds: [RIGHT.id], windowsPrompts: false });
    expect(manager.activeScreenId).toBe(RIGHT.id);
  });

  it('switches only to an allowed monitor and releases the input first', async () => {
    const { manager, events, indicators, releaseInput, incoming } = setup();
    incoming();
    await manager.respond(consent());
    const count = events.length;
    manager.selectScreen(RIGHT.id);
    manager.selectScreen('unknown');
    expect(manager.activeScreenId).toBe(MAIN.id);
    expect(events).toHaveLength(count);

    manager.selectScreen(LEFT.id);
    expect(manager.activeScreenId).toBe(LEFT.id);
    expect(releaseInput).toHaveBeenCalledOnce();
    expect(indicators.setScreen).toHaveBeenCalledWith(LEFT.id);
    expect(events.at(-1)).toEqual({
      type: 'screens',
      screens: [LEFT, MAIN],
      activeId: LEFT.id,
    });
  });

  it('does not show a monitor that is connected during the session', async () => {
    const { manager, events, displays, incoming } = setup();
    displays.list = [MAIN];
    incoming();
    await manager.respond(VIEW);
    displays.list = [MAIN, RIGHT];
    manager.displaysChanged();
    expect(events.at(-1)).toEqual({ type: 'screens', screens: [MAIN], activeId: MAIN.id });
    manager.selectScreen(RIGHT.id);
    expect(manager.activeScreenId).toBe(MAIN.id);
  });

  it('goes to another allowed monitor when the shown one is removed', async () => {
    const { manager, events, displays, incoming } = setup();
    incoming();
    await manager.respond(consent());
    displays.list = [LEFT, RIGHT];
    manager.displaysChanged();
    expect(events.at(-1)).toEqual({ type: 'screens', screens: [LEFT], activeId: LEFT.id });
  });

  it('ends the session when no allowed monitor is left', async () => {
    const { manager, events, displays, incoming } = setup();
    incoming();
    await manager.respond(consent());
    displays.list = [RIGHT];
    manager.displaysChanged();
    expect(events.at(-1)).toEqual({ type: 'ended', reason: 'screen-removed' });
    expect(manager.activeScreenId).toBeNull();
  });

  it('refuses a consent without a connected monitor', async () => {
    const { manager, events, indicators, incoming } = setup();
    incoming();
    expect(
      await manager.respond({ access: 'control', screenIds: ['gone'], windowsPrompts: false }),
    ).toBeNull();
    expect(indicators.show).not.toHaveBeenCalled();
    expect(events.at(-1)).toEqual({ type: 'ended', reason: 'screen-removed' });
  });

  it('updates the choice while the student decides', () => {
    const { manager, events, displays, incoming } = setup();
    incoming();
    displays.list = [MAIN];
    manager.displaysChanged();
    expect(events.at(-1)).toEqual({ type: 'screens', screens: [MAIN], activeId: null });
    expect(manager.activeScreenId).toBeNull();
  });
});

describe('recovery after a lost connection to the server', () => {
  const ready: ServerMessage = {
    type: 'session.ready',
    sessionId: ID,
    iceServers: [],
    resumeToken: TOKEN,
  };
  const resume = { type: 'session.resume', sessionId: ID, resumeToken: TOKEN };

  async function active() {
    const context = setup();
    context.connecting();
    context.manager.handle(ready);
    expect(context.manager.checkOtp(context.otp.value)).toEqual({ ok: true });
    await context.manager.respond(CONTROL);
    return context;
  }

  it('keeps an active session and takes it back when connected again', async () => {
    const { manager, sent, events, connection, indicators } = await active();
    connection.online = false;
    manager.connectionLost(true);
    manager.connectionLost(true); // every status change on the way
    expect(manager.inputAllowed).toBe(true);
    expect(indicators.hide).not.toHaveBeenCalled();
    connection.online = true;
    manager.connectionRestored();
    expect(sent.at(-1)).toEqual(resume);
    manager.handle({ type: 'session.resumed', sessionId: ID });
    expect(events.at(-1)).toEqual({ type: 'resumed' });
    vi.advanceTimersByTime(SESSION_RECOVERY_MS);
    expect(manager.captureAllowed).toBe(true);
  });

  it('releases the input and tells the student while the peer connection is broken', async () => {
    const { manager, indicators, releaseInput } = await active();
    releaseInput.mockClear();
    manager.setInterrupted(true);
    expect(releaseInput).toHaveBeenCalled();
    expect(indicators.setReconnecting).toHaveBeenLastCalledWith(true);
    manager.setInterrupted(false);
    expect(indicators.setReconnecting).toHaveBeenLastCalledWith(false);
    expect(manager.inputAllowed).toBe(true);
  });

  it('gives up after two minutes', async () => {
    const { manager, events, indicators } = await active();
    manager.connectionLost(true);
    vi.advanceTimersByTime(SESSION_RECOVERY_MS - 1);
    expect(manager.captureAllowed).toBe(true);
    vi.advanceTimersByTime(1);
    expect(manager.captureAllowed).toBe(false);
    expect(indicators.hide).toHaveBeenCalled();
    expect(events.at(-1)).toEqual({ type: 'ended', reason: 'connection-failed' });
  });

  it('ends a session that is not active yet or was stopped on purpose', async () => {
    const first = setup();
    first.incoming();
    first.manager.handle(ready);
    first.manager.connectionLost(true);
    expect(first.events.at(-1)).toEqual({ type: 'ended', reason: 'peer-disconnected' });

    const second = await active();
    second.manager.connectionLost(false);
    expect(second.events.at(-1)).toEqual({ type: 'ended', reason: 'peer-disconnected' });
  });

  it('lets the student end it while offline and tells the server later', async () => {
    const { manager, sent, connection, indicators } = await active();
    connection.online = false;
    manager.connectionLost(true);
    manager.stop();
    expect(indicators.hide).toHaveBeenCalled();
    expect(manager.captureAllowed).toBe(false);
    connection.online = true;
    manager.connectionRestored();
    expect(sent.slice(-2)).toEqual([
      resume,
      { type: 'session.end', sessionId: ID, reason: 'student-ended' },
    ]);
    sent.length = 0;
    manager.connectionRestored();
    expect(sent).toEqual([]);
  });

  it('does not take back an old session after two minutes', async () => {
    const { manager, sent, connection } = await active();
    connection.online = false;
    manager.stop();
    vi.advanceTimersByTime(SESSION_RECOVERY_MS);
    connection.online = true;
    manager.connectionRestored();
    expect(sent.filter((m) => m.type === 'session.resume')).toEqual([]);
  });

  it('works for the teacher too', () => {
    const { manager, sent, events } = setup();
    manager.request('123456789');
    manager.handle(ready);
    manager.connectionLost(true);
    manager.connectionRestored();
    expect(sent.at(-1)).toEqual(resume);
    manager.handle({ type: 'session.end', sessionId: ID, reason: 'peer-disconnected' });
    expect(events.at(-1)).toEqual({ type: 'ended', reason: 'peer-disconnected' });
  });
});

describe('teacher session', () => {
  const ready: ServerMessage = {
    type: 'session.ready',
    sessionId: ID,
    iceServers: [],
    resumeToken: TOKEN,
  };

  it('requests, relays and never allows capture', () => {
    const { manager, sent, events } = setup();
    manager.request('123456789');
    manager.handle(ready);
    expect(events).toEqual([{ type: 'ready', sessionId: ID, iceServers: [], relayOnly: false }]);
    manager.signal({ type: 'rtc.offer', sessionId: ID, sdp: 'x' });
    expect(sent.map((m) => m.type)).toEqual(['session.request', 'rtc.offer']);
    expect(manager.captureAllowed).toBe(false);
    manager.stop();
    expect(sent.at(-1)).toEqual({ type: 'session.end', sessionId: ID, reason: 'teacher-ended' });
  });

  it('reports a failed request and can try again', () => {
    const { manager, events, connection } = setup();
    manager.request('123456789');
    manager.handle({ type: 'error', code: 'DEVICE_OFFLINE', message: '' });
    expect(events.at(-1)).toEqual({ type: 'request-failed', code: 'DEVICE_OFFLINE' });
    connection.online = false;
    manager.request('123456789');
    expect(events.at(-1)).toEqual({ type: 'request-failed', code: 'NOT_CONNECTED' });
  });

  it('ends a session that was cancelled before the server answered', () => {
    const { manager, sent } = setup();
    manager.request('123456789');
    manager.end('teacher-ended');
    manager.handle(ready);
    expect(sent.at(-1)).toEqual({ type: 'session.end', sessionId: ID, reason: 'teacher-ended' });
  });
});
