import { ArgumentsHost, Catch, ExceptionFilter, HttpException, Logger } from '@nestjs/common';
import type { Response } from 'express';
import { AppException } from '../exceptions/app.exception';
import { responseMeta } from '../interceptors/envelope';

const CODES: Record<number, string> = {
  400: 'VALIDATION_FAILED',
  401: 'UNAUTHENTICATED',
  403: 'FORBIDDEN',
  404: 'NOT_FOUND',
  409: 'CONFLICT',
  429: 'RATE_LIMITED',
};

interface Failure {
  status: number;
  code: string;
  message: string;
  details: object;
}

/** Maps every error to the error envelope. Unexpected errors never show their message. */
@Catch()
export class AllExceptionsFilter implements ExceptionFilter {
  private readonly logger = new Logger('Exceptions');

  catch(exception: unknown, host: ArgumentsHost): void {
    const response = host.switchToHttp().getResponse<Response>();
    const { status, code, message, details } = this.describe(exception);
    if (status >= 500) {
      const error = exception as Error;
      this.logger.error(error?.message ?? String(exception), error?.stack);
    }
    if (response.headersSent) {
      response.end();
      return;
    }
    response.status(status).json({
      success: false,
      message,
      data: null,
      meta: responseMeta(),
      error: { code, details },
    });
  }

  private describe(exception: unknown): Failure {
    if (exception instanceof AppException) {
      const { status, code, message, details } = exception;
      return { status, code, message, details };
    }
    const status = this.statusOf(exception);
    if (status >= 500) {
      return { status, code: 'INTERNAL', message: 'Unexpected error', details: {} };
    }
    const code = CODES[status] ?? 'BAD_REQUEST';
    return { status, code, message: (exception as Error).message, details: {} };
  }

  private statusOf(exception: unknown): number {
    if (exception instanceof HttpException) return exception.getStatus();
    // The body parser marks its client errors as safe to show (`expose`). Errors from other
    // libraries may carry an upstream API's status, which is not ours to pass on.
    const { status, expose } = (exception ?? {}) as { status?: unknown; expose?: unknown };
    return expose === true && typeof status === 'number' && status < 500 ? status : 500;
  }
}
