import {
  applyDecorators,
  CanActivate,
  ExecutionContext,
  Inject,
  Injectable,
  Optional,
  SetMetadata,
  UseGuards,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { AppException } from '../exceptions/app.exception';
import type { AuthUser } from './auth-user';
import type { AuthedRequest } from './current-user.decorator';

export const CITY_ACCESS = Symbol('CITY_ACCESS');

/** What the identity module knows about which cities a user may work on (ADR-0009). */
export interface CityAccess {
  /** Throws 403 `CITY_FORBIDDEN` unless the user may act on that city. `null` is a state or national item. */
  assertAllowed(user: AuthUser, cityId: string | null): Promise<void>;
  /** The city ids a list query must be limited to, or `null` when the user is not limited (admin). */
  visibleCityIds(user: AuthUser): Promise<string[] | null>;
}

export const CITY_SCOPE = 'auth:cityScope';

export type CityScopeSource = 'params' | 'query' | 'body';

interface CityScopeTarget {
  source: CityScopeSource;
  key: string;
  required?: boolean;
}

export interface CityScopeOptions {
  /**
   * Fail closed: a request that names no city is refused with 400 `CITY_REQUIRED` unless the caller is
   * an admin (who is not limited to cities). Use it on routes that act on one city's data.
   */
  required?: boolean;
}

/**
 * Checks the city id found in `params`, `query` or `body` under `key` before the handler runs.
 * By default a request that names no city passes: it is then the service's job to limit what it returns
 * with `CityAccess.visibleCityIds`. With `{ required: true }` it fails closed for non-admins instead.
 */
export const CityScoped = (source: CityScopeSource, key: string, options: CityScopeOptions = {}) =>
  applyDecorators(
    SetMetadata(CITY_SCOPE, { source, key, required: options.required === true }),
    UseGuards(CityScopeGuard),
  );

@Injectable()
export class CityScopeGuard implements CanActivate {
  constructor(
    private readonly reflector: Reflector,
    @Optional() @Inject(CITY_ACCESS) private readonly access?: CityAccess,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const target = this.reflector.getAllAndOverride<CityScopeTarget | undefined>(CITY_SCOPE, [
      context.getHandler(),
      context.getClass(),
    ]);
    if (!target) return true;
    const request = context.switchToHttp().getRequest<AuthedRequest>();
    const user = request.user;
    // A route marked @Public() has no user; the guard has nothing to protect there.
    if (!user) throw new AppException('UNAUTHENTICATED', 'Authentication required', 401);
    if (!this.access) throw new AppException('CITY_FORBIDDEN', 'City access is not available', 403);

    const source = request[target.source] as Record<string, unknown> | undefined;
    const value = source?.[target.key];
    if (value === undefined || value === null || value === '') {
      if (target.required && user.role !== 'admin') {
        throw new AppException('CITY_REQUIRED', `${target.key} is required`, 400);
      }
      return true;
    }
    if (typeof value !== 'string') {
      throw new AppException('VALIDATION_FAILED', 'Validation failed', 400, {
        errors: [`${target.key} must be a string`],
      });
    }
    await this.access.assertAllowed(user, value);
    return true;
  }
}
