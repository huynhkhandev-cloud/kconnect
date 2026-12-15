import { NextRequest, NextResponse } from 'next/server';
import { twoFactorChallengeRequestSchema, type AuthTokensResponse } from '@kconnect/shared';
import { getUpstreamApiBaseUrl, setSessionCookies } from '@/lib/http/bff.util';
import type { ApiEnvelope } from '@/lib/http/api.client';

export async function POST(request: NextRequest) {
  let rawBody: unknown;
  try {
    rawBody = await request.json();
  } catch {
    return NextResponse.json(
      {
        success: false,
        data: null,
        error: { code: 'validation_failed', message: 'Invalid JSON request body' },
        meta: {},
      },
      { status: 400 },
    );
  }

  const parsed = twoFactorChallengeRequestSchema.safeParse(rawBody);
  if (!parsed.success) {
    return NextResponse.json(
      {
        success: false,
        data: null,
        error: {
          code: 'validation_failed',
          message: 'Invalid verification code',
          details: parsed.error.issues.map((issue) => ({
            field: issue.path.map(String).join('.') || undefined,
            issue: issue.message,
          })),
        },
        meta: {},
      },
      { status: 400 },
    );
  }

  const upstream = await fetch(`${getUpstreamApiBaseUrl()}/auth/2fa/challenge`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Accept: 'application/json',
      'User-Agent': request.headers.get('user-agent') ?? 'kconnect-dashboard-bff',
    },
    body: JSON.stringify(parsed.data),
    cache: 'no-store',
  });

  const payload = (await upstream.json()) as ApiEnvelope<AuthTokensResponse>;
  if (!upstream.ok || !payload.success || !payload.data) {
    return NextResponse.json(payload, { status: upstream.status });
  }

  const { refresh_token, access_token, expires_in, user } = payload.data;
  const response = NextResponse.json(
    {
      success: true,
      data: { access_token, expires_in, user },
      error: null,
      meta: payload.meta,
    },
    { status: 200 },
  );

  setSessionCookies(response, refresh_token);
  return response;
}
