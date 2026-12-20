import { z } from 'zod';

/** Without characters that are easily confused: 0/O, 1/I/L. */
export const OTP_ALPHABET = '23456789ABCDEFGHJKMNPQRSTUVWXYZ';
export const OTP_LENGTH = 6;
/** Wrong attempts after which the password is replaced and the session ends. */
export const OTP_MAX_ATTEMPTS = 3;

/** One-time password that the student tells the teacher. Never sent to the server. */
export const OtpSchema = z.string().regex(new RegExp(`^[${OTP_ALPHABET}]{${OTP_LENGTH}}$`));

/** Accepts what people type (spaces, dashes, small letters); null if it cannot be a password. */
export function parseOtp(input: string): string | null {
  return OtpSchema.safeParse(input.replace(/[\s-]/g, '').toUpperCase()).data ?? null;
}

/** Teacher -> student, the first message: proves that the student has given the password. */
export const AuthOtpSchema = z.object({ type: z.literal('auth.otp'), otp: OtpSchema });

/** Student -> teacher: wrong password, try again. After the last attempt the session ends. */
export const AuthFailSchema = z.object({
  type: z.literal('auth.fail'),
  attemptsLeft: z.number().int().positive(),
});
