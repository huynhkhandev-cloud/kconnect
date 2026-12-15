import { NextResponse, type NextRequest } from 'next/server';
import { SESSION_HINT_COOKIE_NAME } from '@/lib/http/bff.util';

const PROTECTED_PREFIXES = ['/inbox', '/contacts', '/live', '/reports', '/kb', '/settings'];
const AUTH_ONLY_PATHS = ['/login', '/forgot-password', '/reset-password', '/accept-invite'];

export function proxy(request: NextRequest) {
  const { pathname } = request.nextUrl;
  const hasSessionHint = request.cookies.get(SESSION_HINT_COOKIE_NAME)?.value === '1';

  const isProtected = PROTECTED_PREFIXES.some(
    (prefix) => pathname === prefix || pathname.startsWith(`${prefix}/`),
  );

  if (isProtected && !hasSessionHint) {
    const loginUrl = new URL('/login', request.url);
    loginUrl.searchParams.set('next', pathname);
    return NextResponse.redirect(loginUrl);
  }

  const isAuthPage = AUTH_ONLY_PATHS.some((path) => pathname === path);
  if (isAuthPage && hasSessionHint && pathname === '/login') {
    return NextResponse.redirect(new URL('/inbox', request.url));
  }

  return NextResponse.next();
}

export const config = {
  matcher: [
    '/inbox/:path*',
    '/contacts/:path*',
    '/live/:path*',
    '/reports/:path*',
    '/kb/:path*',
    '/settings/:path*',
    '/login',
  ],
};
