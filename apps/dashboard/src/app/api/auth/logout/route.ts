import { NextRequest, NextResponse } from 'next/server';
import {
  clearSessionCookies,
  getUpstreamApiBaseUrl,
  REFRESH_COOKIE_NAME,
  verifyCsrfDoubleSubmit,
} from '@/lib/http/bff.util';

export async function POST(request: NextRequest) {
  if (!verifyCsrfDoubleSubmit(request)) {
    return NextResponse.json(
      {
        success: false,
        data: null,
        error: { code: 'forbidden', message: 'CSRF verification failed' },
        meta: {},
      },
      { status: 403 },
    );
  }

  const refreshToken = request.cookies.get(REFRESH_COOKIE_NAME)?.value;
  const authHeader = request.headers.get('authorization');

  if (authHeader) {
    try {
      await fetch(`${getUpstreamApiBaseUrl()}/auth/logout`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Accept: 'application/json',
          Authorization: authHeader,
        },
        body: JSON.stringify(refreshToken ? { refresh_token: refreshToken } : {}),
        cache: 'no-store',
      });
    } catch {
      // Best-effort upstream revocation; always clear local session cookies
    }
  }

  const response = NextResponse.json(
    {
      success: true,
      data: { revoked: true },
      error: null,
      meta: {},
    },
    { status: 200 },
  );

  clearSessionCookies(response);
  return response;
}
