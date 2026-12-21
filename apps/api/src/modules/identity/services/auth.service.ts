import { Inject, Injectable, Logger } from '@nestjs/common';
import type { AuthUser } from '../../../core/auth/auth-user';
import { SecretBox } from '../../../core/auth/secret-box';
import { generateTotpSecret, otpauthUri, verifyTotp } from '../../../core/auth/totp';
import type { AppConfig } from '../../../core/config/app-config';
import { APP_CONFIG } from '../../../core/config/config.module';
import type { User } from '../../../core/database/generated/client';
import { AppException } from '../../../core/exceptions/app.exception';
import type { LoginDto } from '../dto/auth.dto';
import { toUserDto, UserDto } from '../dto/user.dto';
import { SessionRepository } from '../repositories/session.repository';
import { UserRepository } from '../repositories/user.repository';
import { PasswordService } from './password.service';
import {
  ACCESS_TTL_SECONDS,
  hashRefreshSecret,
  REFRESH_TTL_MS,
  TokenService,
} from './token.service';

/** 5 failed logins within 15 minutes lock the account for 15 minutes (Feature002 §4). */
export const LOCKOUT_FAILURES = 5;
export const LOCKOUT_WINDOW_MS = 15 * 60 * 1000;
export const LOCKOUT_DURATION_MS = 15 * 60 * 1000;

export interface ClientInfo {
  ip: string | null;
  userAgent: string | null;
}

export interface Tokens {
  accessToken: string;
  expiresIn: number;
  user: UserDto;
  /** For the httpOnly cookie only; never part of a response body. */
  refreshToken: string;
  refreshExpiresAt: Date;
}

const invalidCredentials = () =>
  new AppException('AUTH_INVALID_CREDENTIALS', 'Email or password is wrong', 401);
const unauthenticated = () => new AppException('UNAUTHENTICATED', 'Authentication required', 401);

@Injectable()
export class AuthService {
  private readonly logger = new Logger(AuthService.name);
  private readonly box: SecretBox;

  constructor(
    private readonly users: UserRepository,
    private readonly sessions: SessionRepository,
    private readonly passwords: PasswordService,
    private readonly tokens: TokenService,
    @Inject(APP_CONFIG) private readonly config: AppConfig,
  ) {
    this.box = new SecretBox(config.auth.sessionSecret);
  }

  async login(dto: LoginDto, client: ClientInfo): Promise<Tokens> {
    const now = new Date();
    const user = await this.users.findByEmail(dto.email.trim().toLowerCase());
    if (!user || !user.isActive) {
      await this.passwords.verifyAgainstNobody(dto.password);
      throw invalidCredentials();
    }
    // Checked before the password, so a locked account tells a guesser nothing.
    this.assertNotLocked(user, now);
    if (!(await this.passwords.verify(user.passwordHash, dto.password))) {
      await this.registerFailure(user, now);
      throw invalidCredentials();
    }
    if (user.totpEnabled) await this.checkTotp(user, dto.totpCode, now);

    await this.users.recordLogin(user.id, now);
    return this.openSession(user, client, now);
  }

  async refresh(refreshToken: string | undefined): Promise<Tokens> {
    const now = new Date();
    const parsed = this.tokens.parseRefresh(refreshToken);
    if (!parsed) throw unauthenticated();
    const session = await this.sessions.findById(parsed.sessionId);
    if (!session || session.revokedAt || session.expiresAt <= now) throw unauthenticated();

    const user = await this.users.findById(session.userId);
    if (!user || !user.isActive) {
      await this.sessions.revoke(session.id, now);
      throw unauthenticated();
    }
    const secret = this.tokens.newRefreshSecret();
    const expiresAt = new Date(now.getTime() + REFRESH_TTL_MS);
    const rotated = await this.sessions.rotate(
      session.id,
      hashRefreshSecret(parsed.secret),
      hashRefreshSecret(secret),
      expiresAt,
      now,
    );
    if (!rotated) {
      // A live session was presented with a token that is not its current one: an old token is
      // being replayed, so either side may be a thief. End the session; the owner logs in again.
      await this.sessions.revoke(session.id, now);
      this.logger.warn({ message: 'Refresh token reuse; session revoked', sessionId: session.id });
      throw unauthenticated();
    }
    return this.issue(user, session.id, secret, expiresAt, now);
  }

  async logout(caller: AuthUser): Promise<void> {
    await this.sessions.revoke(caller.sessionId, new Date());
  }

  async me(caller: AuthUser): Promise<UserDto> {
    return toUserDto(await this.activeUser(caller.id));
  }

  async changePassword(
    caller: AuthUser,
    currentPassword: string,
    newPassword: string,
  ): Promise<void> {
    const user = await this.activeUser(caller.id);
    await this.requirePassword(user, currentPassword, 'Current password is wrong');
    if (newPassword === currentPassword) {
      throw new AppException('VALIDATION_FAILED', 'Validation failed', 400, {
        errors: ['newPassword must differ from the current password'],
      });
    }
    await this.users.update(user.id, {
      passwordHash: await this.passwords.hash(newPassword),
      mustChangePassword: false,
    });
    // Other devices must sign in again with the new password.
    await this.sessions.revokeAllForUser(user.id, new Date(), caller.sessionId);
  }

  async totpSetup(caller: AuthUser, password: string): Promise<{ otpauthUri: string }> {
    const user = await this.activeUser(caller.id);
    // A stolen access token alone must not be able to enrol an attacker's authenticator.
    await this.requirePassword(user, password, 'Password is wrong');
    if (user.totpEnabled) {
      throw new AppException('TOTP_ALREADY_ENABLED', 'TOTP is already enabled', 409);
    }
    const secret = generateTotpSecret();
    await this.users.update(user.id, { totpSecret: this.box.seal(secret), totpEnabled: false });
    return { otpauthUri: otpauthUri(this.config.auth.totpIssuer, user.email, secret) };
  }

  async totpVerify(caller: AuthUser, code: string): Promise<UserDto> {
    const user = await this.activeUser(caller.id);
    if (user.totpEnabled) {
      throw new AppException('TOTP_ALREADY_ENABLED', 'TOTP is already enabled', 409);
    }
    if (!user.totpSecret) {
      throw new AppException('TOTP_NOT_SET_UP', 'Start TOTP setup first', 409);
    }
    this.assertNotLocked(user, new Date());
    const secret = this.openSecret(user.totpSecret);
    if (!secret || !verifyTotp(secret, code, Date.now())) {
      await this.registerFailure(user, new Date());
      throw new AppException('AUTH_TOTP_INVALID', 'The code is not valid', 401);
    }
    return toUserDto(await this.users.update(user.id, { totpEnabled: true }));
  }

  private async checkTotp(user: User, code: string | undefined, now: Date): Promise<void> {
    if (!code) throw new AppException('AUTH_TOTP_REQUIRED', 'A TOTP code is required', 401);
    const secret = user.totpSecret ? this.openSecret(user.totpSecret) : null;
    if (!secret || !verifyTotp(secret, code, now.getTime())) {
      // A wrong code after a right password still counts toward the lockout.
      await this.registerFailure(user, now);
      throw new AppException('AUTH_TOTP_INVALID', 'The code is not valid', 401);
    }
  }

  /** Wrong passwords on authenticated endpoints count toward the same lockout as login. */
  private async requirePassword(user: User, password: string, message: string): Promise<void> {
    this.assertNotLocked(user, new Date());
    if (await this.passwords.verify(user.passwordHash, password)) return;
    await this.registerFailure(user, new Date());
    throw new AppException('AUTH_INVALID_CREDENTIALS', message, 401);
  }

  private assertNotLocked(user: User, now: Date): void {
    if (user.lockedUntil && user.lockedUntil > now) {
      throw new AppException('AUTH_LOCKED', 'Too many failed logins; try again later', 423, {
        lockedUntil: user.lockedUntil.toISOString(),
      });
    }
  }

  /** A seed sealed under a rotated SESSION_SECRET cannot be opened; that is an auth failure, not a 500. */
  private openSecret(sealed: string): string | null {
    try {
      return this.box.open(sealed);
    } catch {
      this.logger.error({
        message: 'Sealed TOTP seed could not be opened; was SESSION_SECRET rotated?',
      });
      return null;
    }
  }

  private async registerFailure(user: User, now: Date): Promise<void> {
    await this.users.startFailureWindowIfStale(user.id, now, LOCKOUT_WINDOW_MS);
    if ((await this.users.incrementFailures(user.id)) >= LOCKOUT_FAILURES) {
      await this.users.lock(user.id, new Date(now.getTime() + LOCKOUT_DURATION_MS));
      this.logger.warn({ message: 'Account locked after failed logins', userId: user.id });
    }
  }

  private async openSession(user: User, client: ClientInfo, now: Date): Promise<Tokens> {
    const secret = this.tokens.newRefreshSecret();
    const expiresAt = new Date(now.getTime() + REFRESH_TTL_MS);
    const session = await this.sessions.create({
      userId: user.id,
      refreshTokenHash: hashRefreshSecret(secret),
      expiresAt,
      userAgent: client.userAgent?.slice(0, 255) ?? null,
      ip: client.ip,
    });
    return this.issue(user, session.id, secret, expiresAt, now);
  }

  private issue(user: User, sessionId: string, secret: string, expiresAt: Date, now: Date): Tokens {
    const caller: AuthUser = {
      id: user.id,
      role: user.role,
      sessionId,
      mustChangePassword: user.mustChangePassword,
    };
    return {
      accessToken: this.tokens.signAccess(caller, now),
      expiresIn: ACCESS_TTL_SECONDS,
      user: toUserDto(user),
      refreshToken: this.tokens.formatRefresh(sessionId, secret),
      refreshExpiresAt: expiresAt,
    };
  }

  private async activeUser(id: string): Promise<User> {
    const user = await this.users.findById(id);
    if (!user || !user.isActive) throw unauthenticated();
    return user;
  }
}
