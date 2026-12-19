import { buildApp } from './app.js';
import { loadConfig } from './config.js';

const config = loadConfig();

const app = buildApp(config, {
  logger: {
    level: config.logLevel,
    ...(config.prettyLogs ? { transport: { target: 'pino-pretty' } } : {}),
  },
});

const shutdown = async (signal: string): Promise<void> => {
  app.log.info({ signal }, 'shutting down');
  await app.close();
  process.exit(0);
};
process.on('SIGINT', () => void shutdown('SIGINT'));
process.on('SIGTERM', () => void shutdown('SIGTERM'));

try {
  await app.listen({ host: config.host, port: config.port });
} catch (err) {
  app.log.error(err);
  process.exit(1);
}
