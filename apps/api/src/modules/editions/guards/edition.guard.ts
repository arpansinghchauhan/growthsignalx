import { CanActivate, ExecutionContext, Injectable } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import type { Request } from 'express';
import { API_PREFIX } from '../../../core/configure-app';
import { AppException } from '../../../core/exceptions/app.exception';
import { SKIP_EDITION } from '../decorators/skip-edition.decorator';
import { EditionsService } from '../services/editions.service';

/** Matched against the route pattern, so a controller cannot forget to ask for the check. */
const PUBLIC_API = new RegExp(`^(/${API_PREFIX})?/public(/|$)`);

/** Every public endpoint needs a known `X-Edition`, set by the web app (ARCHITECTURE §5.1). */
@Injectable()
export class EditionGuard implements CanActivate {
  constructor(
    private readonly reflector: Reflector,
    private readonly editions: EditionsService,
  ) {}

  canActivate(context: ExecutionContext): boolean {
    const request = context.switchToHttp().getRequest<Request>();
    const route = (request.route as { path?: string } | undefined)?.path ?? '';
    if (!PUBLIC_API.test(route)) return true;
    const skip = this.reflector.getAllAndOverride<boolean>(SKIP_EDITION, [
      context.getHandler(),
      context.getClass(),
    ]);
    if (skip) return true;
    const header = request.headers['x-edition'];
    if (typeof header === 'string' && this.editions.exists(header)) return true;
    throw new AppException('EDITION_REQUIRED', 'A valid X-Edition header is required', 400);
  }
}
