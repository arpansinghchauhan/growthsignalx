import { AsyncResource } from 'node:async_hooks';
import { Logger } from '@nestjs/common';
import type { NextFunction, Request, Response } from 'express';
import { RequestContextService } from './request-context.service';

/** Gives every request its ids and writes one access log line when it finishes. */
export function requestContext() {
  const context = new RequestContextService();
  const logger = new Logger('http');
  return (request: Request, response: Response, next: NextFunction) => {
    context.run({}, () => {
      const started = Date.now();
      let logged = false;
      // `close` follows `finish`, and is the only event of a client that hung up.
      const log = AsyncResource.bind(() => {
        if (logged) return;
        logged = true;
        logger.log({
          message: response.writableFinished ? 'request completed' : 'request aborted',
          method: request.method,
          // Without the query string: it can carry signatures or personal data.
          path: request.originalUrl.split('?')[0],
          status: response.statusCode,
          durationMs: Date.now() - started,
        });
      });
      response.on('finish', log);
      response.on('close', log);
      next();
    });
  };
}
