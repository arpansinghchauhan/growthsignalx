import { createHash, randomBytes } from 'node:crypto';
import { Inject, Injectable } from '@nestjs/common';
import { AuthUser, ROLES, Role, TokenVerifier } from '../../../core/auth/auth-user';
import { signJwt, verifyJwt } from '../../../core/auth/jwt';
import type { AppConfig } from '../../../core/config/app-config';
import { APP_CONFIG } from '../../../core/config/config.module';

export const ACCESS_TTL_SECONDS = 15 * 60;
export const REFRESH_TTL_MS = 7 * 24 * 60 * 60 * 1000;

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export const hashRefreshSecret = (secret: string): string =>
  createHash('sha256').update(secret).digest('hex');

/** Access tokens (stateless JWT) and the refresh token format `<sessionId>.<secret>`. */
@Injectable()
export class TokenService implements TokenVerifier {
  private readonly secret: string;

  constructor(@Inject(APP_CONFIG) config: AppConfig) {
    this.secret = config.auth.sessionSecret;
  }

  signAccess(user: AuthUser, now: Date = new Date()): string {
    const iat = Math.floor(now.getTime() / 1000);
    return signJwt(
      {
        sub: user.id,
        role: user.role,
        sid: user.sessionId,
        ...(user.mustChangePassword ? { mcp: true } : {}),
        iat,
        exp: iat + ACCESS_TTL_SECONDS,
      },
      this.secret,
    );
  }

  verify(token: string): AuthUser | null {
    const claims = verifyJwt(token, this.secret, Math.floor(Date.now() / 1000));
    const role = ROLES.find((known) => known === claims?.role);
    if (!claims || !role || !UUID.test(claims.sub) || !UUID.test(claims.sid)) return null;
    return {
      id: claims.sub,
      role: role satisfies Role,
      sessionId: claims.sid,
      mustChangePassword: claims.mcp === true,
    };
  }

  newRefreshSecret(): string {
    return randomBytes(32).toString('base64url');
  }

  formatRefresh(sessionId: string, secret: string): string {
    return `${sessionId}.${secret}`;
  }

  /** Null when the value is not shaped like one of ours. */
  parseRefresh(token: string | undefined): { sessionId: string; secret: string } | null {
    const [sessionId, secret, extra] = (token ?? '').split('.');
    if (extra !== undefined || !sessionId || !secret || !UUID.test(sessionId)) return null;
    return { sessionId, secret };
  }
}
