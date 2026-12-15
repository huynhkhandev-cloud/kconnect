import { HttpStatus } from '@nestjs/common';
import type { ApiErrorDetail, ErrorCode } from '@kconnect/shared';

export const ERROR_CODE_HTTP_STATUS: Record<ErrorCode, number> = {
  validation_failed: HttpStatus.BAD_REQUEST,
  invalid_file_type: HttpStatus.BAD_REQUEST,
  file_too_large: HttpStatus.BAD_REQUEST,
  too_many_files: HttpStatus.BAD_REQUEST,
  unauthenticated: HttpStatus.UNAUTHORIZED,
  token_expired: HttpStatus.UNAUTHORIZED,
  invalid_credentials: HttpStatus.UNAUTHORIZED,
  refresh_token_reused: HttpStatus.UNAUTHORIZED,
  forbidden: HttpStatus.FORBIDDEN,
  account_disabled: HttpStatus.FORBIDDEN,
  account_locked: HttpStatus.FORBIDDEN,
  origin_not_allowed: HttpStatus.FORBIDDEN,
  identity_verification_failed: HttpStatus.FORBIDDEN,
  not_found: HttpStatus.NOT_FOUND,
  ticket_not_found: HttpStatus.NOT_FOUND,
  contact_not_found: HttpStatus.NOT_FOUND,
  user_not_found: HttpStatus.NOT_FOUND,
  team_not_found: HttpStatus.NOT_FOUND,
  channel_not_found: HttpStatus.NOT_FOUND,
  version_conflict: HttpStatus.CONFLICT,
  already_assigned: HttpStatus.CONFLICT,
  invalid_status_transition: HttpStatus.CONFLICT,
  duplicate_resource: HttpStatus.CONFLICT,
  has_open_tickets: HttpStatus.CONFLICT,
  payload_too_large: HttpStatus.PAYLOAD_TOO_LARGE,
  business_rule_violated: HttpStatus.UNPROCESSABLE_ENTITY,
  rate_limited: HttpStatus.TOO_MANY_REQUESTS,
  tenant_context_missing: HttpStatus.INTERNAL_SERVER_ERROR,
  workspace_not_found: HttpStatus.NOT_FOUND,
  workspace_suspended: HttpStatus.FORBIDDEN,
  feature_not_in_plan: HttpStatus.PAYMENT_REQUIRED,
  limit_reached: HttpStatus.PAYMENT_REQUIRED,
  quota_exceeded: HttpStatus.PAYMENT_REQUIRED,
  subscription_required: HttpStatus.PAYMENT_REQUIRED,
  step_up_required: HttpStatus.FORBIDDEN,
  internal_error: HttpStatus.INTERNAL_SERVER_ERROR,
  service_unavailable: HttpStatus.SERVICE_UNAVAILABLE,
};

/**
 * Typed domain/application error mapped to HTTP status codes at the presentation boundary.
 */
export class AppError extends Error {
  readonly code: ErrorCode;
  readonly statusCode: number;
  readonly details?: ApiErrorDetail[];

  constructor(code: ErrorCode, message: string, details?: ApiErrorDetail[]) {
    super(message);
    this.name = 'AppError';
    this.code = code;
    this.statusCode = ERROR_CODE_HTTP_STATUS[code];
    this.details = details;
  }
}

const HTTP_STATUS_TO_ERROR_CODE: Record<number, ErrorCode> = {
  [HttpStatus.BAD_REQUEST]: 'validation_failed',
  [HttpStatus.UNAUTHORIZED]: 'unauthenticated',
  [HttpStatus.FORBIDDEN]: 'forbidden',
  [HttpStatus.NOT_FOUND]: 'not_found',
  [HttpStatus.CONFLICT]: 'version_conflict',
  [HttpStatus.PAYLOAD_TOO_LARGE]: 'payload_too_large',
  [HttpStatus.UNPROCESSABLE_ENTITY]: 'business_rule_violated',
  [HttpStatus.TOO_MANY_REQUESTS]: 'rate_limited',
  [HttpStatus.SERVICE_UNAVAILABLE]: 'service_unavailable',
};

export function mapHttpStatusToErrorCode(status: number): ErrorCode {
  return HTTP_STATUS_TO_ERROR_CODE[status] ?? 'internal_error';
}
