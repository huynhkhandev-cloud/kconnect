import { WIDGET_SESSION_TTL_SECONDS } from '@kconnect/shared';
import jwt from 'jsonwebtoken';
import { AppError } from '../errors/app-error.util';

const WIDGET_JWT_ISSUER = 'kconnect-api';
const WIDGET_JWT_AUDIENCE = 'kconnect:widget';

export interface WidgetSessionClaims {
  contactId: string;
  channelId: string;
  channelToken?: string;
  visitorId: string;
  iat: number;
  exp: number;
}

interface RawWidgetJwtPayload {
  sub?: unknown;
  cid?: unknown;
  ct?: unknown;
  vid?: unknown;
  iat?: unknown;
  exp?: unknown;
}

export function signWidgetSessionToken(
  params: { contactId: string; channelId: string; channelToken?: string; visitorId: string },
  secret: string,
  ttlSeconds = WIDGET_SESSION_TTL_SECONDS,
): string {
  return jwt.sign(
    {
      sub: params.contactId,
      cid: params.channelId,
      ct: params.channelToken,
      vid: params.visitorId,
    },
    secret,
    {
      algorithm: 'HS256',
      expiresIn: ttlSeconds,
      issuer: WIDGET_JWT_ISSUER,
      audience: WIDGET_JWT_AUDIENCE,
    },
  );
}

export function verifyWidgetSessionToken(token: string, secret: string): WidgetSessionClaims {
  try {
    const decoded = jwt.verify(token, secret, {
      algorithms: ['HS256'],
      issuer: WIDGET_JWT_ISSUER,
      audience: WIDGET_JWT_AUDIENCE,
    }) as RawWidgetJwtPayload;

    if (
      typeof decoded.sub !== 'string' ||
      typeof decoded.cid !== 'string' ||
      (decoded.ct !== undefined && typeof decoded.ct !== 'string') ||
      typeof decoded.vid !== 'string' ||
      typeof decoded.iat !== 'number' ||
      typeof decoded.exp !== 'number'
    ) {
      throw new AppError('unauthenticated', 'Invalid widget session token');
    }

    return {
      contactId: decoded.sub,
      channelId: decoded.cid,
      channelToken: decoded.ct,
      visitorId: decoded.vid,
      iat: decoded.iat,
      exp: decoded.exp,
    };
  } catch (err) {
    if (err instanceof AppError) {
      throw err;
    }
    if (err instanceof jwt.TokenExpiredError) {
      throw new AppError('token_expired', 'Widget session token has expired');
    }
    throw new AppError('unauthenticated', 'Invalid widget session token');
  }
}
