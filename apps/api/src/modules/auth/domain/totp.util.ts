import { createHash, createHmac, randomBytes, timingSafeEqual } from 'node:crypto';

const BASE32_ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
const TOTP_PERIOD_SECONDS = 30;
const TOTP_DIGITS = 6;
const RECOVERY_CODE_COUNT = 8;

export function base32Encode(buffer: Buffer): string {
  let bits = 0;
  let value = 0;
  let output = '';

  for (const byte of buffer) {
    value = (value << 8) | byte;
    bits += 8;
    while (bits >= 5) {
      output += BASE32_ALPHABET[(value >>> (bits - 5)) & 31];
      bits -= 5;
    }
  }

  if (bits > 0) {
    output += BASE32_ALPHABET[(value << (5 - bits)) & 31];
  }

  return output;
}

export function base32Decode(input: string): Buffer {
  const cleaned = input
    .trim()
    .toUpperCase()
    .replace(/[\s=-]+/g, '');
  let bits = 0;
  let value = 0;
  const bytes: number[] = [];

  for (const ch of cleaned) {
    const idx = BASE32_ALPHABET.indexOf(ch);
    if (idx === -1) {
      throw new Error(`Invalid Base32 character: ${ch}`);
    }
    value = (value << 5) | idx;
    bits += 5;
    if (bits >= 8) {
      bytes.push((value >>> (bits - 8)) & 0xff);
      bits -= 8;
    }
  }

  return Buffer.from(bytes);
}

export function generateTotpSecret(numBytes = 20): string {
  return base32Encode(randomBytes(numBytes));
}

export function computeHotpCode(secret: Buffer, counter: number, digits = TOTP_DIGITS): string {
  const counterBuf = Buffer.alloc(8);
  counterBuf.writeBigUInt64BE(BigInt(counter), 0);

  const digest = createHmac('sha1', secret).update(counterBuf).digest();
  const offset = digest[digest.length - 1]! & 0x0f;
  const binary =
    ((digest[offset]! & 0x7f) << 24) |
    ((digest[offset + 1]! & 0xff) << 16) |
    ((digest[offset + 2]! & 0xff) << 8) |
    (digest[offset + 3]! & 0xff);

  const modulo = 10 ** digits;
  return String(binary % modulo).padStart(digits, '0');
}

export function generateTotpCode(
  base32Secret: string,
  timestampMs: number = Date.now(),
  periodSeconds: number = TOTP_PERIOD_SECONDS,
): string {
  const secretBuf = base32Decode(base32Secret);
  const counter = Math.floor(timestampMs / 1000 / periodSeconds);
  return computeHotpCode(secretBuf, counter, TOTP_DIGITS);
}

export function verifyTotpCode(
  base32Secret: string,
  rawCode: string,
  timestampMs: number = Date.now(),
  windowSteps = 1,
  periodSeconds: number = TOTP_PERIOD_SECONDS,
): boolean {
  const normalized = rawCode.replace(/[\s-]+/g, '');
  if (!/^\d{6}$/.test(normalized)) {
    return false;
  }

  let secretBuf: Buffer;
  try {
    secretBuf = base32Decode(base32Secret);
  } catch {
    return false;
  }

  const baseCounter = Math.floor(timestampMs / 1000 / periodSeconds);
  const inputBuf = Buffer.from(normalized, 'utf8');
  let matched = false;

  for (let offset = -windowSteps; offset <= windowSteps; offset += 1) {
    const counter = baseCounter + offset;
    if (counter < 0) continue;
    const expected = computeHotpCode(secretBuf, counter, TOTP_DIGITS);
    const expectedBuf = Buffer.from(expected, 'utf8');
    if (expectedBuf.length === inputBuf.length && timingSafeEqual(expectedBuf, inputBuf)) {
      matched = true;
    }
  }

  return matched;
}

export function buildOtpAuthUri(params: {
  issuer: string;
  accountName: string;
  secret: string;
}): string {
  const label = `${encodeURIComponent(params.issuer)}:${encodeURIComponent(params.accountName)}`;
  const query = new URLSearchParams({
    secret: params.secret,
    issuer: params.issuer,
    algorithm: 'SHA1',
    digits: String(TOTP_DIGITS),
    period: String(TOTP_PERIOD_SECONDS),
  });
  return `otpauth://totp/${label}?${query.toString()}`;
}

export function generateRecoveryCodes(count = RECOVERY_CODE_COUNT): string[] {
  const codes: string[] = [];
  for (let i = 0; i < count; i += 1) {
    const hex = randomBytes(5).toString('hex').toUpperCase();
    codes.push(`${hex.slice(0, 5)}-${hex.slice(5, 10)}`);
  }
  return codes;
}

export function hashRecoveryCode(rawCode: string): string {
  const normalized = rawCode
    .trim()
    .toUpperCase()
    .replace(/[^A-Z0-9]/g, '');
  return createHash('sha256').update(normalized, 'utf8').digest('hex');
}

export function findMatchingRecoveryCodeHash(
  rawCode: string,
  storedHashes: string[],
): string | null {
  const normalized = rawCode
    .trim()
    .toUpperCase()
    .replace(/[^A-Z0-9]/g, '');
  if (normalized.length < 6) {
    return null;
  }
  const candidate = createHash('sha256').update(normalized, 'utf8').digest('hex');
  const candidateBuf = Buffer.from(candidate, 'utf8');

  let found: string | null = null;
  for (const stored of storedHashes) {
    const storedBuf = Buffer.from(stored, 'utf8');
    if (storedBuf.length === candidateBuf.length && timingSafeEqual(storedBuf, candidateBuf)) {
      found = stored;
    }
  }
  return found;
}
