/** How the connection feels to the teacher. */
export type ConnectionLevel = 'good' | 'fair' | 'poor';

export interface ConnectionStats {
  level: ConnectionLevel;
  /** Round trip in milliseconds; null until ICE has measured it. */
  rttMs: number | null;
  /** Lost video packets since the previous sample, in percent. */
  lossPercent: number;
  /** Video received since the previous sample, kilobits per second. */
  bitrateKbps: number;
  fps: number;
  width: number;
  height: number;
  /** Through the TURN server instead of directly. */
  relay: boolean;
}

/** The counters that the next sample is compared with. */
export interface StatsSample {
  timestamp: number;
  bytes: number;
  packetsReceived: number;
  packetsLost: number;
}

const POOR_RTT_MS = 400;
const FAIR_RTT_MS = 150;
const POOR_LOSS_PERCENT = 8;
const FAIR_LOSS_PERCENT = 2;

/**
 * The frame rate and the bitrate are not judged: a still screen sends few frames on a good network.
 * Only what the teacher feels as lag counts: the round trip and the losses.
 */
export function connectionLevel(rttMs: number | null, lossPercent: number): ConnectionLevel {
  const rtt = rttMs ?? 0;
  if (rtt >= POOR_RTT_MS || lossPercent >= POOR_LOSS_PERCENT) return 'poor';
  if (rtt >= FAIR_RTT_MS || lossPercent >= FAIR_LOSS_PERCENT) return 'fair';
  return 'good';
}

type Stat = Record<string, unknown> & { id: string; type: string };

const num = (value: unknown): number => (typeof value === 'number' && isFinite(value) ? value : 0);

/** Reads a `getStats()` report of the teacher's side. Null while nothing is received yet. */
export function summarizeStats(
  report: Iterable<Stat>,
  previous: StatsSample | null,
): { stats: ConnectionStats; sample: StatsSample } | null {
  const byId = new Map<string, Stat>();
  for (const stat of report) byId.set(stat.id, stat);
  const stats = [...byId.values()];

  const video = stats.find((s) => s.type === 'inbound-rtp' && s['kind'] === 'video');
  if (!video) return null;
  const transport = stats.find((s) => s.type === 'transport');
  const pairId = transport?.['selectedCandidatePairId'];
  const pair =
    (typeof pairId === 'string' ? byId.get(pairId) : undefined) ??
    stats.find((s) => s.type === 'candidate-pair' && s['nominated'] && s['state'] === 'succeeded');

  const sample: StatsSample = {
    timestamp: num(video['timestamp']),
    bytes: num(video['bytesReceived']),
    packetsReceived: num(video['packetsReceived']),
    packetsLost: num(video['packetsLost']),
  };
  let bitrateKbps = 0;
  let lossPercent = 0;
  if (previous && sample.timestamp > previous.timestamp) {
    const seconds = (sample.timestamp - previous.timestamp) / 1000;
    bitrateKbps = Math.max(0, ((sample.bytes - previous.bytes) * 8) / 1000 / seconds);
    const received = sample.packetsReceived - previous.packetsReceived;
    const lost = sample.packetsLost - previous.packetsLost;
    if (received + lost > 0 && lost > 0) lossPercent = (lost / (received + lost)) * 100;
  }

  const rtt = pair?.['currentRoundTripTime'];
  const rttMs = typeof rtt === 'number' && isFinite(rtt) ? Math.round(rtt * 1000) : null;
  const candidate = (id: unknown): Stat | undefined =>
    typeof id === 'string' ? byId.get(id) : undefined;
  const relay = [pair?.['localCandidateId'], pair?.['remoteCandidateId']].some(
    (id) => candidate(id)?.['candidateType'] === 'relay',
  );

  return {
    sample,
    stats: {
      level: connectionLevel(rttMs, lossPercent),
      rttMs,
      lossPercent: Math.round(lossPercent * 10) / 10,
      bitrateKbps: Math.round(bitrateKbps),
      fps: Math.round(num(video['framesPerSecond'])),
      width: num(video['frameWidth']),
      height: num(video['frameHeight']),
      relay,
    },
  };
}
