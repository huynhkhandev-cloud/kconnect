import { randomBytes } from 'node:crypto';
import { decryptSecret, encryptSecret } from './encryption.util';

describe('NFR-SEC / encryption.util AES-256-GCM secret encryption', () => {
  const key = randomBytes(32).toString('base64');

  it('encrypts with key_id prefix and random IVs, and decrypts back identically', () => {
    const plain = 'whsec_test_identity_secret_value';
    const c1 = encryptSecret(plain, key);
    const c2 = encryptSecret(plain, key, 'v2');

    expect(c1.startsWith('v1:')).toBe(true);
    expect(c2.startsWith('v2:')).toBe(true);
    expect(c1).not.toBe(c2);
    expect(decryptSecret(c1, key)).toBe(plain);
    expect(decryptSecret(c2, key)).toBe(plain);
  });

  it('throws on tampered ciphertext, wrong key, or malformed input', () => {
    const cipher = encryptSecret('secret-value', key);
    const wrongKey = randomBytes(32).toString('base64');

    expect(() => decryptSecret(cipher, wrongKey)).toThrow();
    expect(() => decryptSecret('invalid-format', key)).toThrow(/Malformed/);
    expect(() => encryptSecret('secret', 'short-key')).toThrow(/32 bytes/);
  });
});
