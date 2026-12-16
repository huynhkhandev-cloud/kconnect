import { createHash, randomBytes } from 'node:crypto';
import type { PlatformRole, UserRole, WorkspaceRole } from '@kconnect/shared';
import jwt, { TokenExpiredError } from 'jsonwebtoken';
import { AppError } from '../errors/app-error.util';
import type { AccessTokenClaims } from './auth-user.types';

export const JWT_ISSUER = 'kconnect-api';
export const JWT_AUDIENCE = 'kconnect-dashboard';
export const JWT_MFA_AUDIENCE = 'kconnect-mfa';
export const JWT_ALGORITHM = 'HS256' as const;

export function signMfaChallengeToken(params: {
  userId: string;
  secret: string;
  ttlSeconds?: number;
}): string {
  return jwt.sign({ purpose: 'mfa_challenge' }, params.secret, {
    algorithm: JWT_ALGORITHM,
    subject: params.userId,
    issuer: JWT_ISSUER,
    audience: JWT_MFA_AUDIENCE,
    expiresIn: params.ttlSeconds ?? 300,
  });
}

export function verifyMfaChallengeToken(token: string, secret: string): { userId: string } {
  try {
    const decoded = jwt.verify(token, secret, {
      algorithms: [JWT_ALGORITHM],
      issuer: JWT_ISSUER,
      audience: JWT_MFA_AUDIENCE,
    });

    if (
      typeof decoded !== 'object' ||
      decoded === null ||
      typeof decoded.sub !== 'string' ||
      (decoded as Record<string, unknown>).purpose !== 'mfa_challenge'
    ) {
      throw new AppError('unauthenticated', 'Invalid two-factor challenge token');
    }

    return { userId: decoded.sub };
  } catch (err) {
    if (err instanceof AppError) {
      throw err;
    }
    if (err instanceof TokenExpiredError) {
      throw new AppError('token_expired', 'Two-factor challenge has expired; please sign in again');
    }
    throw new AppError('unauthenticated', 'Invalid two-factor challenge token');
  }
}

export function signAccessToken(params: {
  userId: string;
  role: UserRole;
  sid: string;
  secret: string;
  ttlSeconds: number;
  workspaceId?: string;
  workspaceRole?: WorkspaceRole | 'viewer';
  platformRole?: PlatformRole;
  sessionVersion?: string;
  impersonatedBy?: string;
  supportSessionId?: string;
  supportVersion?: number;
  supportMode?: 'read_only' | 'elevated';
}): string {
  const payload: Record<string, unknown> = {
    role: params.role,
    sid: params.sid,
  };
  if (params.workspaceId) payload.wid = params.workspaceId;
  if (params.workspaceRole) payload.wrole = params.workspaceRole;
  if (params.sessionVersion) payload.sv = params.sessionVersion;
  if (params.platformRole) payload.pr = params.platformRole;
  if (params.impersonatedBy) payload.impersonated_by = params.impersonatedBy;
  if (params.supportSessionId) payload.sm = params.supportSessionId;
  if (params.supportVersion) payload.smv = params.supportVersion;
  if (params.supportMode) payload.sm_mode = params.supportMode;

  return jwt.sign(payload, params.secret, {
    algorithm: JWT_ALGORITHM,
    subject: params.userId,
    issuer: JWT_ISSUER,
    audience: JWT_AUDIENCE,
    expiresIn: params.ttlSeconds,
  });
}

export function verifyAccessToken(token: string, secret: string): AccessTokenClaims {
  try {
    const decoded = jwt.verify(token, secret, {
      algorithms: [JWT_ALGORITHM],
      issuer: JWT_ISSUER,
      audience: JWT_AUDIENCE,
    });

    if (
      typeof decoded !== 'object' ||
      decoded === null ||
      typeof decoded.sub !== 'string' ||
      typeof (decoded as Record<string, unknown>).role !== 'string' ||
      typeof (decoded as Record<string, unknown>).sid !== 'string'
    ) {
      throw new AppError('unauthenticated', 'Invalid access token');
    }

    const claims = decoded as unknown as AccessTokenClaims;
    if (
      claims.sm !== undefined ||
      claims.impersonated_by !== undefined ||
      claims.sm_mode !== undefined ||
      claims.smv !== undefined ||
      claims.wrole === 'viewer'
    ) {
      if (
        !claims.sm ||
        !claims.wid ||
        claims.pr ||
        claims.impersonated_by !== claims.sub ||
        !Number.isSafeInteger(claims.smv) ||
        (claims.sm_mode !== 'read_only' && claims.sm_mode !== 'elevated') ||
        claims.wrole !== (claims.sm_mode === 'read_only' ? 'viewer' : 'admin')
      ) {
        throw new AppError('unauthenticated', 'Invalid support token');
      }
    }
    return claims;
  } catch (err) {
    if (err instanceof AppError) {
      throw err;
    }
    if (err instanceof TokenExpiredError) {
      throw new AppError('token_expired', 'Access token has expired');
    }
    throw new AppError('unauthenticated', 'Invalid access token');
  }
}

export function generateOpaqueToken(bytes = 32): string {
  return randomBytes(bytes).toString('base64url');
}

export function hashOpaqueToken(rawToken: string): string {
  return createHash('sha256').update(rawToken, 'utf8').digest('hex');
}
