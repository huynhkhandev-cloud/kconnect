import type { Request } from 'express';
import type { RequestWithId } from '../logging/logging.config';

export interface HttpAuditContext {
  ip: string | null;
  userAgent: string | null;
  requestId: string | null;
}

export function extractHttpAuditContext(req: Request): HttpAuditContext {
  const withId = req as RequestWithId;
  return {
    ip: req.ip ?? null,
    userAgent: typeof req.headers['user-agent'] === 'string' ? req.headers['user-agent'] : null,
    requestId: withId.requestId ?? null,
  };
}
