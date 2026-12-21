import { describe, expect, it } from 'vitest';
import { connectionLevel, summarizeStats } from '../renderer/src/app/rtc/connection-stats';

function report(at: number, video: Record<string, number>, relay = false) {
  return [
    {
      id: 'IT01V',
      type: 'inbound-rtp',
      kind: 'video',
      timestamp: at,
      ...video,
    },
    { id: 'T01', type: 'transport', selectedCandidatePairId: 'CP1' },
    {
      id: 'CP1',
      type: 'candidate-pair',
      localCandidateId: 'L1',
      remoteCandidateId: 'R1',
      currentRoundTripTime: 0.042,
    },
    { id: 'L1', type: 'local-candidate', candidateType: relay ? 'relay' : 'host' },
    { id: 'R1', type: 'remote-candidate', candidateType: 'srflx' },
  ];
}

const counters = { bytesReceived: 0, packetsReceived: 0, packetsLost: 0 };

describe('connection stats', () => {
  it('has nothing before the video', () => {
    expect(summarizeStats([{ id: 'T01', type: 'transport' }], null)).toBeNull();
  });

  it('counts the bitrate and the losses since the previous sample', () => {
    const first = summarizeStats(report(1000, counters), null);
    expect(first?.stats).toMatchObject({ bitrateKbps: 0, lossPercent: 0, rttMs: 42 });
    const second = summarizeStats(
      report(2000, {
        bytesReceived: 250_000,
        packetsReceived: 190,
        packetsLost: 10,
        framesPerSecond: 29.6,
        frameWidth: 1920,
        frameHeight: 1080,
      }),
      first!.sample,
    );
    expect(second?.stats).toEqual({
      level: 'fair',
      rttMs: 42,
      lossPercent: 5,
      bitrateKbps: 2000,
      fps: 30,
      width: 1920,
      height: 1080,
      relay: false,
    });
  });

  it('tells a TURN connection', () => {
    expect(summarizeStats(report(1000, counters, true), null)?.stats.relay).toBe(true);
  });

  it('judges only the round trip and the losses', () => {
    expect(connectionLevel(null, 0)).toBe('good');
    expect(connectionLevel(149, 1.9)).toBe('good');
    expect(connectionLevel(150, 0)).toBe('fair');
    expect(connectionLevel(20, 2)).toBe('fair');
    expect(connectionLevel(400, 0)).toBe('poor');
    expect(connectionLevel(20, 8)).toBe('poor');
  });
});
