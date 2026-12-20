import { describe, expect, it } from 'vitest';
import { ControlMessageSchema, parseOtp } from '../src/index.js';

describe('one-time password', () => {
  it('accepts what people type', () => {
    expect(parseOtp(' 7k3-p9x ')).toBe('7K3P9X');
  });

  it.each(['', '7K3P9', '7K3P9XX', '7K3P9O', '7К3Р9Х'])('refuses %j', (input) => {
    expect(parseOtp(input)).toBeNull();
  });

  it('is a part of the control messages', () => {
    expect(ControlMessageSchema.safeParse({ type: 'auth.otp', otp: '7K3P9X' }).success).toBe(true);
    expect(ControlMessageSchema.safeParse({ type: 'auth.otp', otp: 'x' }).success).toBe(false);
  });
});
