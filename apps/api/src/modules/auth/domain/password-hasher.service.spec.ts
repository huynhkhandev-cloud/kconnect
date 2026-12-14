import { AppError } from '../../../common/errors/app-error.util';
import { DEFAULT_ARGON2_MEMORY_KIB, PasswordHasherService } from './password-hasher.service';

describe('FR-AUTH-001 / T0.6.1 PasswordHasherService (argon2id)', () => {
  it('hashes and verifies passwords in PHC argon2id format', async () => {
    const hasher = new PasswordHasherService();
    const encoded = await hasher.hash('correct horse battery staple');

    expect(encoded).toMatch(/^\$argon2id\$v=19\$m=19456,t=2,p=1\$/);
    await expect(hasher.verify(encoded, 'correct horse battery staple')).resolves.toBe(true);
    await expect(hasher.verify(encoded, 'wrong-password-attempt')).resolves.toBe(false);
    await expect(hasher.verify('not-a-valid-hash', 'anything')).resolves.toBe(false);
    expect(hasher.needsRehash(encoded)).toBe(false);
  });

  it('enforces minimum password length (10 chars) and breached-password hook', async () => {
    const hasher = new PasswordHasherService({
      breachedChecker: {
        isBreached: (pwd) => Promise.resolve(pwd === 'password123456'),
      },
    });

    await expect(hasher.hash('short1234')).rejects.toBeInstanceOf(AppError);
    await expect(hasher.hash('password123456')).rejects.toMatchObject({
      code: 'validation_failed',
      statusCode: 400,
    });
  });

  it('detects when an older hash requires rehashing due to stronger parameters', async () => {
    const legacyHasher = new PasswordHasherService();
    const weakHash = await legacyHasher.hashRaw('valid-password-1234', {
      memoryCostKiB: 8192,
      timeCost: 1,
      parallelism: 1,
    });

    const upgradedHasher = new PasswordHasherService({
      params: { memoryCostKiB: DEFAULT_ARGON2_MEMORY_KIB * 2, timeCost: 3, parallelism: 1 },
    });

    expect(upgradedHasher.needsRehash(weakHash)).toBe(true);
    expect(upgradedHasher.needsRehash('malformed')).toBe(true);
    await expect(upgradedHasher.verify(weakHash, 'valid-password-1234')).resolves.toBe(true);
    await expect(upgradedHasher.simulateVerify('nonexistent-user')).resolves.toBeUndefined();
  });
});
