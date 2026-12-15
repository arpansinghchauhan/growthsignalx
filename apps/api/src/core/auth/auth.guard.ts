import { CanActivate, ExecutionContext, Injectable } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { AppException } from '../exceptions/app.exception';
import { IS_PUBLIC } from './public.decorator';

/**
 * Every endpoint needs a session unless marked `@Public()` (ENGINEERING_STANDARDS §4). There are
 * no sessions yet, so everything else is refused; Feature002 adds the session and role checks.
 */
@Injectable()
export class AuthGuard implements CanActivate {
  constructor(private readonly reflector: Reflector) {}

  canActivate(context: ExecutionContext): boolean {
    const isPublic = this.reflector.getAllAndOverride<boolean>(IS_PUBLIC, [
      context.getHandler(),
      context.getClass(),
    ]);
    if (isPublic) return true;
    throw new AppException('UNAUTHENTICATED', 'Authentication required', 401);
  }
}
