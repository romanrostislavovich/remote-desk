export interface ServerConfig {
  host: string;
  port: number;
  logLevel: string;
  prettyLogs: boolean;
  /** Secret that allows a client to act as the teacher. */
  teacherKey: string;
  /** SQLite file with the device registry. */
  dbPath: string;
}

const MIN_TEACHER_KEY_LENGTH = 16;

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
  };
}
