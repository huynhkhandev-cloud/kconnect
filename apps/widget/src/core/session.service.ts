const VISITOR_ID_KEY = 'kconnect_visitor_id';
const SESSION_TOKEN_KEY = 'kconnect_session_token';
const SESSION_EXPIRES_KEY = 'kconnect_session_expires_at';

export interface StorageLike {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
}

export function generateUuidV4(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  const bytes = new Uint8Array(16);
  if (typeof crypto !== 'undefined' && typeof crypto.getRandomValues === 'function') {
    crypto.getRandomValues(bytes);
  } else {
    for (let i = 0; i < 16; i++) {
      bytes[i] = Math.floor(Math.random() * 256);
    }
  }
  bytes[6] = ((bytes[6] ?? 0) & 0x0f) | 0x40;
  bytes[8] = ((bytes[8] ?? 0) & 0x3f) | 0x80;
  const hex = Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}

function readCookie(name: string): string | null {
  if (typeof document === 'undefined' || !document.cookie) return null;
  const parts = document.cookie.split(';');
  for (const raw of parts) {
    const [k, ...rest] = raw.trim().split('=');
    if (k === name) {
      return decodeURIComponent(rest.join('='));
    }
  }
  return null;
}

function writeCookie(name: string, value: string, maxAgeSeconds: number): void {
  if (typeof document === 'undefined') return;
  try {
    document.cookie = `${name}=${encodeURIComponent(value)}; path=/; max-age=${maxAgeSeconds}; SameSite=Lax`;
  } catch {
    // Ignore cookie errors in restricted sandboxes
  }
}

export class SessionService {
  private memoryVisitorId: string | null = null;
  private memoryToken: string | null = null;
  private memoryExpiresAt = 0;

  constructor(
    private readonly localStore?: StorageLike | null,
    private readonly sessionStore?: StorageLike | null,
  ) {}

  private getLocal(): StorageLike | null {
    if (this.localStore !== undefined) return this.localStore;
    try {
      return typeof window !== 'undefined' ? window.localStorage : null;
    } catch {
      return null;
    }
  }

  private getSession(): StorageLike | null {
    if (this.sessionStore !== undefined) return this.sessionStore;
    try {
      return typeof window !== 'undefined' ? window.sessionStorage : null;
    } catch {
      return null;
    }
  }

  getOrCreateVisitorId(): string {
    if (this.memoryVisitorId) {
      return this.memoryVisitorId;
    }

    const store = this.getLocal();
    let existing: string | null;
    try {
      existing = store?.getItem(VISITOR_ID_KEY) ?? null;
    } catch {
      existing = null;
    }

    if (!existing) {
      existing = readCookie(VISITOR_ID_KEY);
    }

    if (!existing) {
      existing = generateUuidV4();
    }

    this.persistVisitorId(existing);
    return existing;
  }

  getSessionToken(now = Date.now()): string | null {
    if (this.memoryToken && this.memoryExpiresAt > now + 30_000) {
      return this.memoryToken;
    }

    const store = this.getSession();
    try {
      const token = store?.getItem(SESSION_TOKEN_KEY) ?? null;
      const expRaw = store?.getItem(SESSION_EXPIRES_KEY) ?? '0';
      const exp = Number(expRaw);
      if (token && Number.isFinite(exp) && exp > now + 30_000) {
        this.memoryToken = token;
        this.memoryExpiresAt = exp;
        return token;
      }
    } catch {
      // Ignore storage failures
    }
    return null;
  }

  saveSessionToken(token: string, expiresInSeconds: number, now = Date.now()): void {
    const expiresAt = now + expiresInSeconds * 1000;
    this.memoryToken = token;
    this.memoryExpiresAt = expiresAt;
    const store = this.getSession();
    try {
      store?.setItem(SESSION_TOKEN_KEY, token);
      store?.setItem(SESSION_EXPIRES_KEY, String(expiresAt));
    } catch {
      // Ignore storage quota errors
    }
  }

  clearSessionToken(): void {
    this.memoryToken = null;
    this.memoryExpiresAt = 0;
    const store = this.getSession();
    try {
      store?.removeItem(SESSION_TOKEN_KEY);
      store?.removeItem(SESSION_EXPIRES_KEY);
    } catch {
      // Ignore storage errors
    }
  }

  /**
   * Clears session token AND rotates visitor_id so next user on shared browser starts clean (docs/09 §3).
   */
  logoutAndRotateVisitor(): string {
    this.clearSessionToken();
    const nextVisitorId = generateUuidV4();
    this.persistVisitorId(nextVisitorId);
    return nextVisitorId;
  }

  private persistVisitorId(visitorId: string): void {
    this.memoryVisitorId = visitorId;
    const store = this.getLocal();
    try {
      store?.setItem(VISITOR_ID_KEY, visitorId);
    } catch {
      // Fallback to cookie below
    }
    writeCookie(VISITOR_ID_KEY, visitorId, 365 * 24 * 60 * 60);
  }
}
