import jwt, { TokenExpiredError } from 'jsonwebtoken';
import { JWT_ALGORITHM, JWT_ISSUER } from '../../../common/auth/jwt-token.util';
import { AppError } from '../../../common/errors/app-error.util';

const CSAT_AUDIENCE = 'kconnect-csat';
const CSAT_TOKEN_TTL_SECONDS = 14 * 24 * 60 * 60; // 14 days

export function signCsatToken(params: {
  ticketId: string;
  contactId: string;
  secret: string;
  ttlSeconds?: number;
}): string {
  return jwt.sign({ purpose: 'csat_survey', contact_id: params.contactId }, params.secret, {
    algorithm: JWT_ALGORITHM,
    subject: params.ticketId,
    issuer: JWT_ISSUER,
    audience: CSAT_AUDIENCE,
    expiresIn: params.ttlSeconds ?? CSAT_TOKEN_TTL_SECONDS,
  });
}

export function verifyCsatToken(
  token: string,
  secret: string,
): { ticketId: string; contactId: string } {
  try {
    const decoded = jwt.verify(token, secret, {
      algorithms: [JWT_ALGORITHM],
      issuer: JWT_ISSUER,
      audience: CSAT_AUDIENCE,
    });
    if (
      typeof decoded !== 'object' ||
      decoded === null ||
      typeof decoded.sub !== 'string' ||
      (decoded as Record<string, unknown>).purpose !== 'csat_survey' ||
      typeof (decoded as Record<string, unknown>).contact_id !== 'string'
    ) {
      throw new AppError('unauthenticated', 'Invalid CSAT survey token');
    }
    return {
      ticketId: decoded.sub,
      contactId: (decoded as Record<string, unknown>).contact_id as string,
    };
  } catch (err) {
    if (err instanceof AppError) throw err;
    if (err instanceof TokenExpiredError) {
      throw new AppError('token_expired', 'CSAT survey link has expired');
    }
    throw new AppError('unauthenticated', 'Invalid CSAT survey token');
  }
}
