import { randomInt, timingSafeEqual } from 'node:crypto';
import { OTP_ALPHABET, OTP_LENGTH, OTP_MAX_ATTEMPTS } from '@remote-desk/protocol';

/**
 * The password that the student tells the teacher. It lives only in the memory of this process:
 * neither the server nor the disk ever sees it.
 */
export class OneTimePassword {
  private current = generate();
  private attemptsLeft = OTP_MAX_ATTEMPTS;

  constructor(private readonly onChange: (value: string) => void) {}

  get value(): string {
    return this.current;
  }

  /** Attempts are counted per password, so a new session does not give new ones. */
  check(input: string): { ok: true } | { ok: false; attemptsLeft: number } {
    const [a, b] = [Buffer.from(input), Buffer.from(this.current)];
    if (a.length === b.length && timingSafeEqual(a, b)) return { ok: true };
    const attemptsLeft = --this.attemptsLeft;
    if (attemptsLeft === 0) this.renew();
    return { ok: false, attemptsLeft };
  }

  renew(): void {
    this.current = generate();
    this.attemptsLeft = OTP_MAX_ATTEMPTS;
    this.onChange(this.current);
  }
}

function generate(): string {
  return Array.from(
    { length: OTP_LENGTH },
    () => OTP_ALPHABET[randomInt(OTP_ALPHABET.length)],
  ).join('');
}
