import { NextRequest, NextResponse } from 'next/server';
import { loginRequestSchema, type LoginResponse } from '@kconnect/shared';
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

  const parsed = loginRequestSchema.safeParse(rawBody);
  if (!parsed.success) {
    return NextResponse.json(
      {
        success: false,
        data: null,
        error: {
          code: 'validation_failed',
          message: 'Invalid request',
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

  const upstream = await fetch(`${getUpstreamApiBaseUrl()}/auth/login`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Accept: 'application/json',
      'User-Agent': request.headers.get('user-agent') ?? 'kconnect-dashboard-bff',
    },
    body: JSON.stringify(parsed.data),
    cache: 'no-store',
  });

  const payload = (await upstream.json()) as ApiEnvelope<LoginResponse>;
  if (!upstream.ok || !payload.success || !payload.data) {
    return NextResponse.json(payload, { status: upstream.status });
  }

  const data = payload.data;
  // Two-factor challenge step: pass through without setting session cookies yet
  if ('mfa_required' in data) {
    return NextResponse.json(
      {
        success: true,
        data: {
          mfa_required: true,
          challenge_token: data.challenge_token,
        },
        error: null,
        meta: payload.meta,
      },
      { status: 200 },
    );
  }

  const { refresh_token, access_token, expires_in, user } = data;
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
