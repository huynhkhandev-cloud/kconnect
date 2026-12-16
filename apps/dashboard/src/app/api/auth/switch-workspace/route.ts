import { NextRequest, NextResponse } from 'next/server';
import { switchWorkspaceRequestSchema } from '@kconnect/shared';
import type { ApiEnvelope } from '@/lib/http/api.client';
import {
  getUpstreamApiBaseUrl,
  setSessionCookies,
  verifyCsrfDoubleSubmit,
} from '@/lib/http/bff.util';

interface UpstreamSwitchData {
  access_token: string;
  refresh_token: string;
  expires_in: number;
  user: Record<string, unknown>;
}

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

  const parsed = switchWorkspaceRequestSchema.safeParse(rawBody);
  if (!parsed.success) {
    return NextResponse.json(
      {
        success: false,
        data: null,
        error: {
          code: 'validation_failed',
          message: 'Invalid workspace switch payload',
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

  const authHeader = request.headers.get('authorization');
  const upstream = await fetch(`${getUpstreamApiBaseUrl()}/auth/switch-workspace`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Accept: 'application/json',
      ...(authHeader ? { Authorization: authHeader } : {}),
      'User-Agent': request.headers.get('user-agent') ?? 'kconnect-dashboard-bff',
    },
    body: JSON.stringify(parsed.data),
    cache: 'no-store',
  });

  const payload = (await upstream.json()) as ApiEnvelope<UpstreamSwitchData>;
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
