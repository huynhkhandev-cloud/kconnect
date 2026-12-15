import { NextRequest, NextResponse } from 'next/server';
import { signupRequestSchema, type AuthUserSummary, type WorkspaceDto } from '@kconnect/shared';
import type { ApiEnvelope } from '@/lib/http/api.client';
import { getUpstreamApiBaseUrl, setSessionCookies } from '@/lib/http/bff.util';

interface UpstreamSignupData {
  access_token: string;
  refresh_token: string;
  expires_in: number;
  user: AuthUserSummary;
  workspace: WorkspaceDto;
  default_team_id: string | null;
  default_channel_id: string | null;
}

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

  const parsed = signupRequestSchema.safeParse(rawBody);
  if (!parsed.success) {
    return NextResponse.json(
      {
        success: false,
        data: null,
        error: {
          code: 'validation_failed',
          message: 'Invalid signup payload',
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

  const upstream = await fetch(`${getUpstreamApiBaseUrl()}/auth/signup`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Accept: 'application/json',
      'User-Agent': request.headers.get('user-agent') ?? 'kconnect-dashboard-bff',
    },
    body: JSON.stringify(parsed.data),
    cache: 'no-store',
  });

  const payload = (await upstream.json()) as ApiEnvelope<UpstreamSignupData>;
  if (!upstream.ok || !payload.success || !payload.data) {
    return NextResponse.json(payload, { status: upstream.status });
  }

  const {
    refresh_token,
    access_token,
    expires_in,
    user,
    workspace,
    default_team_id,
    default_channel_id,
  } = payload.data;

  const response = NextResponse.json(
    {
      success: true,
      data: {
        access_token,
        expires_in,
        user,
        workspace,
        default_team_id,
        default_channel_id,
      },
      error: null,
      meta: payload.meta,
    },
    { status: 201 },
  );

  setSessionCookies(response, refresh_token);
  return response;
}
