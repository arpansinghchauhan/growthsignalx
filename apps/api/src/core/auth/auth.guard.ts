import { CanActivate, ExecutionContext, Inject, Injectable, Optional } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { RequestContextService } from '../context/request-context.service';
import { AppException } from '../exceptions/app.exception';
import { AuthUser, Role, roleAtLeast, TOKEN_VERIFIER, TokenVerifier } from './auth-user';
import type { AuthedRequest } from './current-user.decorator';
import { ALLOW_PASSWORD_CHANGE, IS_PUBLIC } from './public.decorator';
import { MIN_ROLE } from './roles.decorator';

const BEARER = /^Bearer ([A-Za-z0-9._-]+)$/;

/**
 * Every endpoint needs a valid access token unless marked `@Public()` (ENGINEERING_STANDARDS §4),
 * and a role at least as high as `@Roles()` (viewer when absent). Without a token verifier
 * (a process that has no identity module) everything not public is refused.
 */
@Injectable()
export class AuthGuard implements CanActivate {
  private readonly context = new RequestContextService();

  constructor(
    private readonly reflector: Reflector,
    @Optional() @Inject(TOKEN_VERIFIER) private readonly verifier?: TokenVerifier,
  ) {}

  canActivate(context: ExecutionContext): boolean {
    const targets = [context.getHandler(), context.getClass()];
    if (this.reflector.getAllAndOverride<boolean>(IS_PUBLIC, targets)) return true;

    const request = context.switchToHttp().getRequest<AuthedRequest>();
    const user = this.authenticate(request.headers.authorization);
    if (!user) throw new AppException('UNAUTHENTICATED', 'Authentication required', 401);

    if (
      user.mustChangePassword &&
      !this.reflector.getAllAndOverride<boolean>(ALLOW_PASSWORD_CHANGE, targets)
    ) {
      throw new AppException('PASSWORD_CHANGE_REQUIRED', 'Change your password first', 403);
    }

    const minimum = this.reflector.getAllAndOverride<Role>(MIN_ROLE, targets) ?? 'viewer';
    if (!roleAtLeast(user.role, minimum)) {
      throw new AppException('FORBIDDEN', 'Your role may not do this', 403);
    }
    request.user = user;
    const current = this.context.get();
    if (current) current.userId = user.id;
    return true;
  }

  private authenticate(header: string | undefined): AuthUser | null {
    const token = header ? BEARER.exec(header)?.[1] : undefined;
    return token && this.verifier ? this.verifier.verify(token) : null;
  }
}
