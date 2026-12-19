import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ClientMessage, ServerMessage } from '@remote-desk/protocol';
import { CONSENT_TIMEOUT_MS, SessionManager } from '../main/session-manager';
import type { SessionEvent } from '../shared/api';

const ID = '6f1c0f0e-7a53-4d0a-9d0e-0f6b1f2a3c4d';
const OTHER_ID = '7f1c0f0e-7a53-4d0a-9d0e-0f6b1f2a3c4d';

function setup() {
  const sent: ClientMessage[] = [];
  const events: SessionEvent[] = [];
  const indicators = {
    prepare: vi.fn(),
    show: vi.fn(async () => undefined as void),
    setMode: vi.fn(),
    hide: vi.fn(),
  };
  const setAttention = vi.fn();
  const connection = { online: true };
  const native = { available: true };
  const onControlEnd = vi.fn();
  const manager = new SessionManager({
    send: (message) => {
      if (connection.online) sent.push(message);
      return connection.online;
    },
    emit: (event) => events.push(event),
    indicators,
    setAttention,
    canControl: () => native.available,
    onControlEnd,
  });
  const incoming = (): void =>
    manager.handle({ type: 'session.incoming', sessionId: ID, teacherName: 'Anna' });
  return {
    manager,
    sent,
    events,
    indicators,
    setAttention,
    connection,
    native,
    onControlEnd,
    incoming,
  };
}

beforeEach(() => void vi.useFakeTimers());
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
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

    const accepted = manager.respond('view-only');
    expect(manager.captureAllowed).toBe(false);
    shown();
    expect(await accepted).toBe('view-only');
    expect(manager.captureAllowed).toBe(true);
  });

  it('refuses the session if the indicators cannot be shown', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const { manager, sent, indicators, incoming } = setup();
    indicators.show.mockRejectedValue(new Error('no window'));
    incoming();
    expect(await manager.respond('view-only')).toBeNull();
    expect(manager.captureAllowed).toBe(false);
    expect(sent).toEqual([{ type: 'session.end', sessionId: ID, reason: 'capture-failed' }]);
  });

  it('does not activate a session that ended while the indicators were loading', async () => {
    const { manager, indicators, incoming } = setup();
    let shown = (): void => undefined;
    indicators.show.mockReturnValue(new Promise<void>((resolve) => (shown = resolve)));
    incoming();
    const accepted = manager.respond('view-only');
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
    await second.manager.respond('view-only');
    vi.advanceTimersByTime(CONSENT_TIMEOUT_MS * 2);
    expect(second.manager.captureAllowed).toBe(true);
  });

  it.each([
    ['stop()', (m: SessionManager) => m.stop(), 'student-ended'],
    ['a lost connection', (m: SessionManager) => m.connectionLost(), 'peer-disconnected'],
  ])('revokes capture and hides the indicators after %s', async (_name, end, reason) => {
    const { manager, events, indicators, incoming } = setup();
    incoming();
    await manager.respond('view-only');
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
    expect(await manager.respond('view-only')).toBeNull();
    expect(indicators.show).not.toHaveBeenCalled();
  });

  it('ignores messages of other sessions', async () => {
    const { manager, sent, events, incoming } = setup();
    incoming();
    await manager.respond('view-only');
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
    expect(await manager.respond('view-only')).toBe('view-only');
    expect(indicators.show).toHaveBeenCalledWith('view-only');
    expect(manager.inputAllowed).toBe(false);
    // The teacher cannot turn it on alone.
    manager.setMode('control');
    expect(manager.inputAllowed).toBe(false);
    expect(indicators.setMode).not.toHaveBeenCalled();
  });

  it('starts with control and follows the mode of the teacher', async () => {
    const { manager, indicators, onControlEnd, incoming } = setup();
    incoming();
    manager.setMode('control'); // too early
    expect(await manager.respond('control')).toBe('control');
    expect(indicators.show).toHaveBeenCalledWith('control');
    expect(manager.inputAllowed).toBe(true);
    expect(onControlEnd).not.toHaveBeenCalled();

    manager.setMode('view-only');
    expect(manager.inputAllowed).toBe(false);
    expect(onControlEnd).toHaveBeenCalledOnce();
    expect(indicators.setMode).toHaveBeenLastCalledWith('view-only');
    manager.setMode('control');
    expect(manager.inputAllowed).toBe(true);
  });

  it('is not allowed before the indicators are visible', async () => {
    const { manager, indicators, incoming } = setup();
    let shown = (): void => undefined;
    indicators.show.mockReturnValue(new Promise<void>((resolve) => (shown = resolve)));
    incoming();
    const accepted = manager.respond('control');
    expect(manager.inputAllowed).toBe(false);
    shown();
    await accepted;
    expect(manager.inputAllowed).toBe(true);
  });

  it('ends together with the session', async () => {
    const { manager, onControlEnd, incoming } = setup();
    incoming();
    await manager.respond('control');
    manager.stop();
    expect(manager.inputAllowed).toBe(false);
    expect(onControlEnd).toHaveBeenCalled();
  });

  it('falls back to viewing when input cannot be applied here', async () => {
    const { manager, native, incoming } = setup();
    native.available = false;
    incoming();
    expect(await manager.respond('control')).toBe('view-only');
    expect(manager.inputAllowed).toBe(false);
  });
});

describe('teacher session', () => {
  const ready: ServerMessage = { type: 'session.ready', sessionId: ID, iceServers: [] };

  it('requests, relays and never allows capture', () => {
    const { manager, sent, events } = setup();
    manager.request('123456789');
    manager.handle(ready);
    expect(events).toEqual([{ type: 'ready', sessionId: ID, iceServers: [] }]);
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
