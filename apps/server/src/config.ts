import type { TurnConfig } from './ice-servers.js';

export interface ServerConfig {
  host: string;
  port: number;
  logLevel: string;
  prettyLogs: boolean;
  /** Secret that allows a client to act as the teacher. */
  teacherKey: string;
  /** SQLite file with the device registry. */
  dbPath: string;
  /** Behind a reverse proxy: take the client address from `X-Forwarded-For`. */
  trustProxy: boolean;
  /** Null: only direct connections, which is enough inside one network. */
  turn: TurnConfig | null;
}

const MIN_TEACHER_KEY_LENGTH = 16;
const MIN_TURN_SECRET_LENGTH = 16;

export function loadConfig(env: NodeJS.ProcessEnv = process.env): ServerConfig {
  const port = Number(env.PORT ?? 8080);
  if (!Number.isInteger(port) || port <= 0 || port > 65535) {
    throw new Error(`Invalid PORT: ${env.PORT}`);
  }
  const teacherKey = env.TEACHER_KEY ?? '';
  if (teacherKey.length < MIN_TEACHER_KEY_LENGTH) {
    throw new Error(`TEACHER_KEY must be set (at least ${MIN_TEACHER_KEY_LENGTH} characters)`);
  }
  return {
    host: env.HOST ?? '0.0.0.0',
    port,
    logLevel: env.LOG_LEVEL ?? 'info',
    prettyLogs: env.NODE_ENV !== 'production',
    teacherKey,
    dbPath: env.DB_PATH ?? 'data/remote-desk.sqlite',
    trustProxy: env.TRUST_PROXY === 'true',
    turn: loadTurn(env),
  };
}

function loadTurn(env: NodeJS.ProcessEnv): TurnConfig | null {
  const urls = (env.TURN_URLS ?? '')
    .split(',')
    .map((url) => url.trim())
    .filter((url) => url !== '');
  if (urls.length === 0) return null;
  const invalid = urls.find((url) => !/^(stun|turns?):[^/]/.test(url));
  if (invalid) throw new Error(`Invalid TURN_URLS: ${invalid}`);
  const secret = env.TURN_SECRET ?? '';
  if (secret.length < MIN_TURN_SECRET_LENGTH) {
    throw new Error(`TURN_SECRET must be set (at least ${MIN_TURN_SECRET_LENGTH} characters)`);
  }
  return { urls, secret };
}
