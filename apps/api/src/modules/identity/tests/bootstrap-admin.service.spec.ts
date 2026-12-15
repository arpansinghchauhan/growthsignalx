import { Logger } from '@nestjs/common';
import type { AppConfig } from '../../../core/config/app-config';
import { loadConfig } from '../../../core/config/app-config';
import { RequestContextService } from '../../../core/context/request-context.service';
import { AuditService } from '../../audit/services/audit.service';
import type { AuditLogRepository } from '../../audit/repositories/audit-log.repository';
import type { UserRepository } from '../repositories/user.repository';
import { BootstrapAdminService } from '../services/bootstrap-admin.service';
import { PasswordService } from '../services/password.service';
import { FakeAuditLogRepository, FakeUserRepository } from './fakes';

const PASSWORD = 'first-password-123';

function setup(bootstrap: { email: string; password: string } | undefined) {
  const config = loadConfig({ DATABASE_URL: 'postgresql://u:p@localhost/x' }, '/repo');
  const withBootstrap: AppConfig = {
    ...config,
    auth: { ...config.auth, bootstrapAdmin: bootstrap },
  };
  const users = new FakeUserRepository();
  const logs = new FakeAuditLogRepository();
  const passwords = new PasswordService();
  const audit = new AuditService(
    logs as unknown as AuditLogRepository,
    new RequestContextService(),
  );
  const service = new BootstrapAdminService(
    users as unknown as UserRepository,
    passwords,
    audit,
    withBootstrap,
  );
  return { service, users, logs, passwords };
}

describe('BootstrapAdminService', () => {
  beforeAll(() => Logger.overrideLogger(false));

  it('creates an admin that must change its password, and audits it without the password', async () => {
    const { service, users, logs, passwords } = setup({
      email: ' Root@Example.ORG ',
      password: PASSWORD,
    });
    expect(await service.run()).toBe(true);
    expect(users.rows).toHaveLength(1);
    const [admin] = users.rows;
    expect(admin).toMatchObject({
      email: 'root@example.org',
      role: 'admin',
      isActive: true,
      mustChangePassword: true,
    });
    expect(await passwords.verify(admin.passwordHash, PASSWORD)).toBe(true);
    expect(logs.rows).toHaveLength(1);
    expect(logs.rows[0]).toMatchObject({ actorId: null, action: 'identity.user.bootstrap' });
    expect(JSON.stringify(logs.rows[0])).not.toContain(PASSWORD);
    expect(JSON.stringify(logs.rows[0])).not.toContain(admin.passwordHash);
  });

  it('does nothing when an active admin already exists', async () => {
    const { service, users } = setup({ email: 'root@example.org', password: PASSWORD });
    await users.create({
      email: 'other@example.org',
      name: 'Other',
      role: 'admin',
      passwordHash: 'x',
      createdBy: null,
    });
    expect(await service.run()).toBe(false);
    expect(users.rows).toHaveLength(1);
  });

  it('runs once: a second boot creates nothing', async () => {
    const { service, users } = setup({ email: 'root@example.org', password: PASSWORD });
    await service.run();
    expect(await service.run()).toBe(false);
    expect(users.rows).toHaveLength(1);
  });

  it('does nothing without the environment values', async () => {
    const { service, users } = setup(undefined);
    expect(await service.run()).toBe(false);
    expect(users.rows).toHaveLength(0);
  });

  it.each([
    ['a short password', { email: 'root@example.org', password: 'short' }],
    ['a bad email', { email: 'not-an-email', password: PASSWORD }],
  ])('creates nothing for %s', async (_name, values) => {
    const { service, users } = setup(values);
    expect(await service.run()).toBe(false);
    expect(users.rows).toHaveLength(0);
  });

  it('does not take over an existing non-admin account', async () => {
    const { service, users } = setup({ email: 'ed@example.org', password: PASSWORD });
    await users.create({
      email: 'ed@example.org',
      name: 'Ed',
      role: 'editor',
      passwordHash: 'x',
      createdBy: null,
    });
    expect(await service.run()).toBe(false);
    expect(users.rows[0].role).toBe('editor');
  });

  it('treats losing a creation race as success of someone else, not an error', async () => {
    const { service, users } = setup({ email: 'root@example.org', password: PASSWORD });
    jest.spyOn(users, 'create').mockRejectedValueOnce({ code: 'P2002' });
    expect(await service.run()).toBe(false);
  });

  it('never fails the boot', async () => {
    const { service, users } = setup({ email: 'root@example.org', password: PASSWORD });
    jest.spyOn(users, 'countActiveAdmins').mockRejectedValueOnce(new Error('db down'));
    await expect(service.onApplicationBootstrap()).resolves.toBeUndefined();
  });
});
