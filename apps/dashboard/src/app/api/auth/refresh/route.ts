import { NextRequest, NextResponse } from 'next/server';
import type { AuthTokensResponse } from '@kconnect/shared';
import type { ApiEnvelope } from '@/lib/http/api.client';
import {
  clearSessionCookies,
  getUpstreamApiBaseUrl,
  REFRESH_COOKIE_NAME,
  setSessionCookies,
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
  if (!refreshToken) {
    const res = NextResponse.json(
      {
        success: false,
        data: null,
        error: { code: 'unauthenticated', message: 'No active session' },
        meta: {},
      },
      { status: 401 },
    );
    clearSessionCookies(res);
    return res;
  }

  const upstream = await fetch(`${getUpstreamApiBaseUrl()}/auth/refresh`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Accept: 'application/json',
      'User-Agent': request.headers.get('user-agent') ?? 'kconnect-dashboard-bff',
    },
    body: JSON.stringify({ refresh_token: refreshToken }),
    cache: 'no-store',
  });

  const payload = (await upstream.json()) as ApiEnvelope<AuthTokensResponse>;
  if (!upstream.ok || !payload.success || !payload.data) {
    const errorRes = NextResponse.json(payload, { status: upstream.status });
    clearSessionCookies(errorRes);
    return errorRes;
  }

  const { refresh_token: nextRefresh, access_token, expires_in, user } = payload.data;
  const response = NextResponse.json(
    {
      success: true,
      data: { access_token, expires_in, user },
      error: null,
      meta: payload.meta,
    },
    { status: 200 },
  );

  setSessionCookies(response, nextRefresh);
  return response;
}
