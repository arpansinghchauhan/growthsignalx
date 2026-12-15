import { Inject, Injectable, Logger, OnApplicationBootstrap } from '@nestjs/common';
import type { AppConfig } from '../../../core/config/app-config';
import { APP_CONFIG } from '../../../core/config/config.module';
import { AuditService } from '../../audit/services/audit.service';
import { PASSWORD_MAX, PASSWORD_MIN } from '../dto/auth.dto';
import { toUserDto } from '../dto/user.dto';
import { UserRepository } from '../repositories/user.repository';
import { PasswordService } from './password.service';

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const isUniqueViolation = (error: unknown) => (error as { code?: string } | null)?.code === 'P2002';

/**
 * Creates the first admin from `ADMIN_BOOTSTRAP_EMAIL` and `ADMIN_BOOTSTRAP_PASSWORD` when no
 * active admin exists (Feature002 §4). The account must choose its own password at first login.
 * Never throws: a bad value is logged (without the password) and the API still starts.
 */
@Injectable()
export class BootstrapAdminService implements OnApplicationBootstrap {
  private readonly logger = new Logger(BootstrapAdminService.name);

  constructor(
    private readonly users: UserRepository,
    private readonly passwords: PasswordService,
    private readonly audit: AuditService,
    @Inject(APP_CONFIG) private readonly config: AppConfig,
  ) {}

  async onApplicationBootstrap(): Promise<void> {
    try {
      await this.run();
    } catch (error) {
      this.logger.error(
        `Bootstrap admin failed: ${error instanceof Error ? error.name : 'unknown error'}`,
      );
    }
  }

  /** True when an admin was created. */
  async run(): Promise<boolean> {
    const wanted = this.config.auth.bootstrapAdmin;
    if (!wanted) return false;
    if ((await this.users.countActiveAdmins()) > 0) return false;

    const email = wanted.email.trim().toLowerCase();
    if (!EMAIL.test(email) || email.length > 254) {
      this.logger.error('ADMIN_BOOTSTRAP_EMAIL is not a valid email address; no admin created');
      return false;
    }
    if (wanted.password.length < PASSWORD_MIN || wanted.password.length > PASSWORD_MAX) {
      this.logger.error(
        `ADMIN_BOOTSTRAP_PASSWORD must be ${PASSWORD_MIN}–${PASSWORD_MAX} characters; no admin created`,
      );
      return false;
    }
    if (await this.users.emailTaken(email)) {
      this.logger.error(
        'ADMIN_BOOTSTRAP_EMAIL belongs to an existing non-admin account; no admin created',
      );
      return false;
    }
    try {
      const user = await this.users.create({
        email,
        name: 'Administrator',
        role: 'admin',
        passwordHash: await this.passwords.hash(wanted.password),
        createdBy: null,
      });
      await this.audit.record({
        actorId: null,
        action: 'identity.user.bootstrap',
        entityType: 'User',
        entityId: user.id,
        after: toUserDto(user),
      });
    } catch (error) {
      if (isUniqueViolation(error)) return false; // another API instance won the race
      throw error;
    }
    this.logger.log('Bootstrap admin created; the password must be changed at first login');
    return true;
  }
}
