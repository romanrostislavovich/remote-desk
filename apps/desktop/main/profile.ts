/**
 * Extracts `--profile=<name>` from argv. Used to run several instances
 * (e.g. student + teacher) on one machine with separate userData folders.
 */
export function parseProfile(argv: readonly string[]): string | null {
  const arg = argv.find((a) => a.startsWith('--profile='));
  if (!arg) return null;
  const name = arg.slice('--profile='.length);
  return /^[a-zA-Z0-9_-]{1,32}$/.test(name) ? name : null;
}

/** Extracts `--dev-url=<url>`; only http(s)://localhost URLs are accepted. */
export function parseDevUrl(argv: readonly string[]): string | null {
  const arg = argv.find((a) => a.startsWith('--dev-url='));
  if (!arg) return null;
  try {
    const url = new URL(arg.slice('--dev-url='.length));
    const local = url.hostname === 'localhost' || url.hostname === '127.0.0.1';
    return local && (url.protocol === 'http:' || url.protocol === 'https:') ? url.toString() : null;
  } catch {
    return null;
  }
}
