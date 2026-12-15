import {
  ArgumentsHost,
  Catch,
  ExceptionFilter,
  HttpException,
  HttpStatus,
  Logger,
  Optional,
} from '@nestjs/common';
import type { ErrorEnvelope } from '@kconnect/shared';
import type { Response } from 'express';
import { REQUEST_ID_HEADER, resolveRequestId, type RequestWithId } from '../logging/logging.config';
import { ErrorTrackerService } from '../observability/error-tracker.service';
import { AppError, mapHttpStatusToErrorCode } from './app-error.util';

@Catch()
export class AppExceptionFilter implements ExceptionFilter {
  private readonly logger = new Logger(AppExceptionFilter.name);

  constructor(
    @Optional()
    private readonly errorTracker?: ErrorTrackerService,
  ) {}

  catch(exception: unknown, host: ArgumentsHost): void {
    if (typeof host.getType === 'function' && host.getType() !== 'http') {
      this.logger.error({ err: exception }, 'Unhandled non-HTTP exception');
      return;
    }

    const http = host.switchToHttp();
    const request = http.getRequest<RequestWithId>();
    const response = http.getResponse<Response>();

    const requestId =
      typeof request.requestId === 'string'
        ? request.requestId
        : resolveRequestId(request.headers[REQUEST_ID_HEADER]);

    response.setHeader(REQUEST_ID_HEADER, requestId);

    if (exception instanceof AppError) {
      const hasDetails =
        exception.details !== undefined &&
        (Array.isArray(exception.details)
          ? exception.details.length > 0
          : Object.keys(exception.details).length > 0);
      const body: ErrorEnvelope = {
        success: false,
        data: null,
        error: {
          code: exception.code,
          message: exception.message,
          ...(hasDetails ? { details: exception.details } : {}),
        },
        meta: { request_id: requestId },
      };
      response.status(exception.statusCode).json(body);
      return;
    }

    if (exception instanceof HttpException) {
      const status = exception.getStatus();
      const code = mapHttpStatusToErrorCode(status);
      const isServerError = status >= Number(HttpStatus.INTERNAL_SERVER_ERROR);

      if (isServerError) {
        this.logger.error(
          { request_id: requestId, status, err: exception },
          'Unhandled HTTP server exception',
        );
      }

      const rawResponse = exception.getResponse();
      const extractedMessage =
        typeof rawResponse === 'string'
          ? rawResponse
          : typeof rawResponse === 'object' &&
              rawResponse !== null &&
              'message' in rawResponse &&
              typeof rawResponse.message === 'string'
            ? rawResponse.message
            : exception.message;

      const body: ErrorEnvelope = {
        success: false,
        data: null,
        error: {
          code,
          message:
            status === Number(HttpStatus.INTERNAL_SERVER_ERROR)
              ? 'An unexpected error occurred'
              : extractedMessage,
        },
        meta: { request_id: requestId },
      };
      response.status(status).json(body);
      return;
    }

    this.logger.error({ request_id: requestId, err: exception }, 'Unhandled unexpected exception');
    void this.errorTracker?.captureException(exception, {
      requestId,
      route: request.url,
    });

    const body: ErrorEnvelope = {
      success: false,
      data: null,
      error: {
        code: 'internal_error',
        message: 'An unexpected error occurred',
      },
      meta: { request_id: requestId },
    };
    response.status(HttpStatus.INTERNAL_SERVER_ERROR).json(body);
  }
}
