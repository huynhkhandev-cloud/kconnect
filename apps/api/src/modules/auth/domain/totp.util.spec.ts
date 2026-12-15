import {
  base32Decode,
  base32Encode,
  buildOtpAuthUri,
  findMatchingRecoveryCodeHash,
  generateRecoveryCodes,
  generateTotpCode,
  generateTotpSecret,
  hashRecoveryCode,
  verifyTotpCode,
} from './totp.util';

describe('T2.10.1 RFC 6238 TOTP & Recovery Codes (unit)', () => {
  it('round-trips Base32 encode/decode cleanly', () => {
    const raw = Buffer.from('12345678901234567890', 'ascii');
    const encoded = base32Encode(raw);
    expect(encoded).toBe('GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ');
    expect(base32Decode(encoded)).toEqual(raw);
  });

  it('matches RFC 6238 SHA-1 test vectors (6-digit truncation)', () => {
    // RFC 6238 Appendix B test secret = ASCII "12345678901234567890"
    const secret = 'GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ';
    // T = 59s -> 8-digit vector 94287082 -> 6-digit = 287082
    expect(generateTotpCode(secret, 59_000)).toBe('287082');
    // T = 1111111109s -> 8-digit vector 07081804 -> 6-digit = 081804
    expect(generateTotpCode(secret, 1_111_111_109_000)).toBe('081804');
    // T = 1234567890s -> 8-digit vector 89005924 -> 6-digit = 005924
    expect(generateTotpCode(secret, 1_234_567_890_000)).toBe('005924');
  });

  it('accepts ±1 30s time-step skew and rejects ±2 steps or malformed codes', () => {
    const secret = generateTotpSecret();
    const now = 1_760_000_000_000;
    const prevStepCode = generateTotpCode(secret, now - 30_000);
    const currStepCode = generateTotpCode(secret, now);
    const nextStepCode = generateTotpCode(secret, now + 30_000);
    const tooOldCode = generateTotpCode(secret, now - 90_000);

    expect(verifyTotpCode(secret, currStepCode, now)).toBe(true);
    expect(verifyTotpCode(secret, prevStepCode, now)).toBe(true);
    expect(verifyTotpCode(secret, nextStepCode, now)).toBe(true);
    expect(
      verifyTotpCode(secret, `${currStepCode.slice(0, 3)} ${currStepCode.slice(3)}`, now),
    ).toBe(true);
    expect(verifyTotpCode(secret, tooOldCode, now)).toBe(false);
    expect(verifyTotpCode(secret, 'abcdef', now)).toBe(false);
  });

  it('builds a standard otpauth:// URI and generates/verifies normalized recovery codes', () => {
    const secret = 'JBSWY3DPEHPK3PXP';
    const uri = buildOtpAuthUri({
      issuer: 'KConnect',
      accountName: 'admin@kconnect.test',
      secret,
    });
    expect(uri).toContain('otpauth://totp/KConnect:admin%40kconnect.test?');
    expect(uri).toContain(`secret=${secret}`);
    expect(uri).toContain('issuer=KConnect');

    const codes = generateRecoveryCodes(8);
    expect(codes).toHaveLength(8);
    expect(new Set(codes).size).toBe(8);
    const hashes = codes.map(hashRecoveryCode);

    // Case-insensitive and punctuation-insensitive lookup
    const target = codes[2]!;
    expect(findMatchingRecoveryCodeHash(target.toLowerCase().replace('-', ' '), hashes)).toBe(
      hashes[2],
    );
    expect(findMatchingRecoveryCodeHash('ZZZZZ-ZZZZZ', hashes)).toBeNull();
  });
});
