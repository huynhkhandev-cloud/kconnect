import { NextResponse, type NextRequest } from 'next/server';
import { SESSION_HINT_COOKIE_NAME } from '@/lib/http/bff.util';
import { buildDashboardSecurityHeaders } from '@/lib/security/security-headers.util';

const PROTECTED_PREFIXES = [
  '/admin',
  '/inbox',
  '/contacts',
  '/live',
  '/reports',
  '/kb',
  '/settings',
  '/onboarding',
];
const AUTH_ONLY_PATHS = [
  '/login',
  '/signup',
  '/forgot-password',
  '/reset-password',
  '/accept-invite',
];

function generateCspNonce(): string {
  const bytes = new Uint8Array(16);
  crypto.getRandomValues(bytes);
  let binary = '';
  for (const b of bytes) binary += String.fromCharCode(b);
  return btoa(binary);
}

function applySecurityHeaders(request: NextRequest, redirect?: URL): NextResponse {
  const nonce = generateCspNonce();
  const apiBaseUrl = process.env.NEXT_PUBLIC_API_URL ?? 'http://localhost:4000';
  const headers = buildDashboardSecurityHeaders(nonce, apiBaseUrl);
  const requestHeaders = new Headers(request.headers);
  requestHeaders.set('x-nonce', nonce);
  requestHeaders.set('Content-Security-Policy', headers['Content-Security-Policy']!);
  const response = redirect
    ? NextResponse.redirect(redirect)
    : NextResponse.next({ request: { headers: requestHeaders } });
  for (const [key, value] of Object.entries(headers)) {
    response.headers.set(key, value);
  }
  return response;
}

export function proxy(request: NextRequest) {
  const { pathname } = request.nextUrl;
  const hasSessionHint = request.cookies.get(SESSION_HINT_COOKIE_NAME)?.value === '1';

  const isProtected = PROTECTED_PREFIXES.some(
    (prefix) => pathname === prefix || pathname.startsWith(`${prefix}/`),
  );

  if (isProtected && !hasSessionHint) {
    const loginUrl = new URL('/login', request.url);
    loginUrl.searchParams.set('next', pathname);
    return applySecurityHeaders(request, loginUrl);
  }

  const isAuthPage = AUTH_ONLY_PATHS.some((path) => pathname === path);
  if (isAuthPage && hasSessionHint && pathname === '/login') {
    return applySecurityHeaders(request, new URL('/inbox', request.url));
  }

  return applySecurityHeaders(request);
}

export const config = {
  matcher: [
    '/admin/:path*',
    '/inbox/:path*',
    '/contacts/:path*',
    '/live/:path*',
    '/reports/:path*',
    '/kb/:path*',
    '/settings/:path*',
    '/onboarding/:path*',
    '/login',
    '/signup',
  ],
};
