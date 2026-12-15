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
      this.logger.error(this.safeMessage(exception), this.safeStack(exception));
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

  /**
   * Prisma messages can quote query arguments, which may be personal data (Standards §8), so
   * only the error's name and code are logged for them.
   */
  private safeMessage(exception: unknown): string {
    const error = exception as { name?: string; code?: string; message?: string } | null;
    if (this.isDatabaseError(error)) {
      return `${error?.name ?? 'DatabaseError'}${error?.code ? ` ${error.code}` : ''}`;
    }
    return error?.message ?? String(exception);
  }

  private safeStack(exception: unknown): string | undefined {
    const error = exception as { name?: string; stack?: string } | null;
    // A stack starts with the message, so database errors log none.
    return this.isDatabaseError(error) ? undefined : error?.stack;
  }

  /** Prisma, its pg driver adapter and pg itself (a SQLSTATE `code`) can quote row values. */
  private isDatabaseError(error: { name?: string; code?: string } | null): boolean {
    return (
      /^Prisma|^DriverAdapter|^DatabaseError$/.test(error?.name ?? '') ||
      /^[0-9A-Z]{5}$/.test(error?.code ?? '')
    );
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
