import { randomBytes, timingSafeEqual } from 'node:crypto';
import type { NextRequest, NextResponse } from 'next/server';
import { CSRF_COOKIE_NAME, CSRF_HEADER_NAME } from './csrf.util';

export const REFRESH_COOKIE_NAME = 'kc_refresh_token';
export const SESSION_HINT_COOKIE_NAME = 'kc_session_hint';
const REFRESH_MAX_AGE_SECONDS = 7 * 24 * 60 * 60;

export function getUpstreamApiBaseUrl(): string {
  const configured =
    process.env.API_INTERNAL_URL ??
    process.env.NEXT_PUBLIC_API_URL ??
    'http://localhost:4000/api/v1';
  return configured.replace(/\/+$/, '');
}

function isSecureCookie(): boolean {
  return process.env.NODE_ENV === 'production';
}

export function setSessionCookies(response: NextResponse, refreshToken: string): void {
  const secure = isSecureCookie();
  const csrfToken = randomBytes(24).toString('base64url');

  response.cookies.set(REFRESH_COOKIE_NAME, refreshToken, {
    httpOnly: true,
    secure,
    sameSite: 'lax',
    path: '/api/auth',
    maxAge: REFRESH_MAX_AGE_SECONDS,
  });

  response.cookies.set(SESSION_HINT_COOKIE_NAME, '1', {
    httpOnly: true,
    secure,
    sameSite: 'lax',
    path: '/',
    maxAge: REFRESH_MAX_AGE_SECONDS,
  });

  response.cookies.set(CSRF_COOKIE_NAME, csrfToken, {
    httpOnly: false,
    secure,
    sameSite: 'lax',
    path: '/',
    maxAge: REFRESH_MAX_AGE_SECONDS,
  });
}

export function clearSessionCookies(response: NextResponse): void {
  const secure = isSecureCookie();

  response.cookies.set(REFRESH_COOKIE_NAME, '', {
    httpOnly: true,
    secure,
    sameSite: 'lax',
    path: '/api/auth',
    maxAge: 0,
  });

  response.cookies.set(SESSION_HINT_COOKIE_NAME, '', {
    httpOnly: true,
    secure,
    sameSite: 'lax',
    path: '/',
    maxAge: 0,
  });

  response.cookies.set(CSRF_COOKIE_NAME, '', {
    httpOnly: false,
    secure,
    sameSite: 'lax',
    path: '/',
    maxAge: 0,
  });
}

export function verifyCsrfDoubleSubmit(request: NextRequest): boolean {
  const cookieToken = request.cookies.get(CSRF_COOKIE_NAME)?.value;
  if (!cookieToken) {
    // Allow first-load refresh where only the httpOnly refresh cookie is present
    return true;
  }
  const headerToken = request.headers.get(CSRF_HEADER_NAME);
  if (!headerToken) {
    return false;
  }
  const a = Buffer.from(cookieToken, 'utf8');
  const b = Buffer.from(headerToken, 'utf8');
  if (a.length !== b.length) {
    return false;
  }
  return timingSafeEqual(a, b);
}
