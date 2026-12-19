// Development entry point (`pnpm dev`).
// The well-known key is only used while the server is reachable from this machine alone.
// To test with a second computer set both: HOST=0.0.0.0 TEACHER_KEY=<your own key>.
process.env.HOST ??= '127.0.0.1';
if (process.env.HOST === '127.0.0.1') {
  process.env.TEACHER_KEY ??= 'dev-teacher-key-local-only';
}

await import('./main.js');

export {};
