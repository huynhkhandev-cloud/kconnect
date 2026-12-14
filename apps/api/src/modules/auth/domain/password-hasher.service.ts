import { argon2, randomBytes, timingSafeEqual } from 'node:crypto';
import { AppError } from '../../../common/errors/app-error.util';

export const MIN_PASSWORD_LENGTH = 10;
export const DEFAULT_ARGON2_MEMORY_KIB = 19_456; // 19 MiB (OWASP minimum)
export const DEFAULT_ARGON2_TIME_COST = 2;
export const DEFAULT_ARGON2_PARALLELISM = 1;
const ARGON2_TAG_LENGTH = 32;
const ARGON2_SALT_LENGTH = 16;
const ARGON2_VERSION = 19;

export interface Argon2Params {
  memoryCostKiB: number;
  timeCost: number;
  parallelism: number;
}

export interface BreachedPasswordChecker {
  isBreached(plainPassword: string): Promise<boolean>;
}

const PHC_REGEX =
  /^\$argon2id\$v=(\d+)\$m=(\d+),t=(\d+),p=(\d+)\$([A-Za-z0-9+/=_-]+)\$([A-Za-z0-9+/=_-]+)$/;

function deriveArgon2id(
  password: string,
  salt: Buffer,
  params: Argon2Params,
  tagLength: number,
): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    argon2(
      'argon2id',
      {
        message: password,
        nonce: salt,
        memory: params.memoryCostKiB,
        passes: params.timeCost,
        parallelism: params.parallelism,
        tagLength,
      },
      (err, derivedKey) => {
        if (err) {
          reject(err);
          return;
        }
        resolve(derivedKey);
      },
    );
  });
}

function toBase64NoPad(buf: Buffer): string {
  return buf.toString('base64').replace(/=+$/, '');
}

function fromBase64NoPad(value: string): Buffer {
  return Buffer.from(value, 'base64');
}

/**
 * Pure domain password hashing and verification service using argon2id (PHC format).
 */
export class PasswordHasherService {
  private readonly params: Argon2Params;
  private readonly breachedChecker?: BreachedPasswordChecker;

  constructor(options?: {
    params?: Partial<Argon2Params>;
    breachedChecker?: BreachedPasswordChecker;
  }) {
    this.params = {
      memoryCostKiB: Math.max(
        DEFAULT_ARGON2_MEMORY_KIB,
        options?.params?.memoryCostKiB ?? DEFAULT_ARGON2_MEMORY_KIB,
      ),
      timeCost: Math.max(
        DEFAULT_ARGON2_TIME_COST,
        options?.params?.timeCost ?? DEFAULT_ARGON2_TIME_COST,
      ),
      parallelism: Math.max(1, options?.params?.parallelism ?? DEFAULT_ARGON2_PARALLELISM),
    };
    this.breachedChecker = options?.breachedChecker;
  }

  async validatePolicy(plainPassword: string): Promise<void> {
    if (plainPassword.length < MIN_PASSWORD_LENGTH) {
      throw new AppError('validation_failed', 'Password does not meet security policy', [
        {
          field: 'password',
          issue: `must be at least ${MIN_PASSWORD_LENGTH} characters long`,
        },
      ]);
    }

    if (this.breachedChecker && (await this.breachedChecker.isBreached(plainPassword))) {
      throw new AppError('validation_failed', 'Password does not meet security policy', [
        {
          field: 'password',
          issue: 'this password has appeared in a known data breach; choose another',
        },
      ]);
    }
  }

  async hash(plainPassword: string): Promise<string> {
    await this.validatePolicy(plainPassword);
    return this.hashRaw(plainPassword, this.params);
  }

  async hashRaw(plainPassword: string, params: Argon2Params = this.params): Promise<string> {
    const salt = randomBytes(ARGON2_SALT_LENGTH);
    const derived = await deriveArgon2id(plainPassword, salt, params, ARGON2_TAG_LENGTH);
    return `$argon2id$v=${ARGON2_VERSION}$m=${params.memoryCostKiB},t=${params.timeCost},p=${params.parallelism}$${toBase64NoPad(salt)}$${toBase64NoPad(derived)}`;
  }

  async verify(encodedHash: string, plainPassword: string): Promise<boolean> {
    const match = PHC_REGEX.exec(encodedHash);
    if (!match) {
      return false;
    }

    const memoryCostKiB = Number(match[2]);
    const timeCost = Number(match[3]);
    const parallelism = Number(match[4]);
    const saltStr = match[5];
    const hashStr = match[6];

    if (!saltStr || !hashStr) {
      return false;
    }

    const salt = fromBase64NoPad(saltStr);
    const expectedHash = fromBase64NoPad(hashStr);
    if (expectedHash.length === 0) {
      return false;
    }

    const actualHash = await deriveArgon2id(
      plainPassword,
      salt,
      { memoryCostKiB, timeCost, parallelism },
      expectedHash.length,
    );

    if (actualHash.length !== expectedHash.length) {
      return false;
    }
    return timingSafeEqual(actualHash, expectedHash);
  }

  needsRehash(encodedHash: string): boolean {
    const match = PHC_REGEX.exec(encodedHash);
    if (!match) {
      return true;
    }
    const version = Number(match[1]);
    const memoryCostKiB = Number(match[2]);
    const timeCost = Number(match[3]);
    const parallelism = Number(match[4]);

    return (
      version !== ARGON2_VERSION ||
      memoryCostKiB < this.params.memoryCostKiB ||
      timeCost < this.params.timeCost ||
      parallelism !== this.params.parallelism
    );
  }

  /**
   * Performs a dummy argon2id derivation to equalize login timing when a user does not exist.
   */
  async simulateVerify(plainPassword: string): Promise<void> {
    const dummySalt = Buffer.alloc(ARGON2_SALT_LENGTH, 0x5a);
    await deriveArgon2id(plainPassword, dummySalt, this.params, ARGON2_TAG_LENGTH);
  }
}
