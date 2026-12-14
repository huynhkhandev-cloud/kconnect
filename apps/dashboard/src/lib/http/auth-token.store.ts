/**
 * Strictly in-memory access token holder.
 * Refresh tokens are NEVER exposed to browser JavaScript (kept in httpOnly BFF cookie).
 */
let currentAccessToken: string | null = null;

export function getAccessToken(): string | null {
  return currentAccessToken;
}

export function setAccessToken(token: string | null): void {
  currentAccessToken = token;
}

export function clearAccessToken(): void {
  currentAccessToken = null;
}
