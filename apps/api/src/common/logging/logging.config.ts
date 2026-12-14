import type { IncomingMessage, ServerResponse } from 'node:http';
import type { Options as PinoHttpOptions } from 'pino-http';
import { ulid } from 'ulid';

export const REQUEST_ID_HEADER = 'x-request-id';

const SAFE_REQUEST_ID_REGEX = /^[A-Za-z0-9._-]{8,64}$/;

export const LOG_REDACT_PATHS: string[] = [
  'req.headers.authorization',
  'req.headers.cookie',
  'req.headers["x-widget-session"]',
  'password',
  'new_password',
  'token',
  'access_token',
  'refresh_token',
  'secret',
  '*.password',
  '*.new_password',
  '*.token',
  '*.access_token',
  '*.refresh_token',
  '*.secret',
  '*.identity_secret',
  '*.api_key',
];

export interface RequestWithId extends IncomingMessage {
  requestId?: string;
}

export function resolveRequestId(incomingHeader?: string | string[]): string {
  const raw = Array.isArray(incomingHeader) ? incomingHeader[0] : incomingHeader;
  if (typeof raw === 'string' && SAFE_REQUEST_ID_REGEX.test(raw.trim())) {
    return raw.trim();
  }
  return ulid();
}

export function createPinoHttpOptions(logLevel: string): PinoHttpOptions {
  return {
    level: logLevel,
    redact: {
      paths: LOG_REDACT_PATHS,
      censor: '[REDACTED]',
    },
    genReqId: (req: IncomingMessage, res: ServerResponse): string => {
      const typedReq = req as RequestWithId;
      const existing =
        typeof typedReq.requestId === 'string'
          ? typedReq.requestId
          : resolveRequestId(req.headers[REQUEST_ID_HEADER]);
      typedReq.requestId = existing;
      res.setHeader(REQUEST_ID_HEADER, existing);
      return existing;
    },
    customProps: (req: IncomingMessage) => {
      const typedReq = req as RequestWithId;
      return {
        request_id:
          typedReq.requestId ?? (typeof typedReq.id === 'string' ? typedReq.id : undefined),
      };
    },
  };
}
