import { Injectable } from '@nestjs/common';
import { EventEmitter2 } from '@nestjs/event-emitter';
import type { AuthUser } from '../../../core/auth/auth-user';
import type { User } from '../../../core/database/generated/client';
import { AppException } from '../../../core/exceptions/app.exception';
import { RequestContextService } from '../../../core/context/request-context.service';
import type { Page } from '../../../core/database/base.repository';
import type { CreateUserDto, ListUsersQueryDto, UpdateUserDto } from '../dto/user-admin.dto';
import { toUserDto, UserDto } from '../dto/user.dto';
import {
  UserCreatedEvent,
  UserDeactivatedEvent,
  UserRoleChangedEvent,
} from '../events/user-events';
import { SessionRepository } from '../repositories/session.repository';
import { UserRepository } from '../repositories/user.repository';
import { PasswordService } from './password.service';

const lastAdmin = () =>
  new AppException('USER_LAST_ADMIN', 'The last active admin cannot be removed or demoted', 409);

const isUniqueViolation = (error: unknown) => (error as { code?: string } | null)?.code === 'P2002';

@Injectable()
export class UsersService {
  constructor(
    private readonly users: UserRepository,
    private readonly sessions: SessionRepository,
    private readonly passwords: PasswordService,
    private readonly events: EventEmitter2,
    private readonly context: RequestContextService,
  ) {}

  async list(query: ListUsersQueryDto): Promise<Page<UserDto>> {
    const page = await this.users.findMany({
      page: query.page,
      limit: query.limit,
      orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
    });
    return { ...page, items: page.items.map(toUserDto) };
  }

  async create(dto: CreateUserDto): Promise<UserDto> {
    const email = dto.email.trim().toLowerCase();
    if (await this.users.emailTaken(email)) throw this.emailTaken();
    let user: User;
    try {
      user = await this.users.create({
        email,
        name: dto.name.trim(),
        role: dto.role,
        passwordHash: await this.passwords.hash(dto.password),
        createdBy: this.context.get()?.userId ?? null,
      });
    } catch (error) {
      if (isUniqueViolation(error)) throw this.emailTaken(); // lost a race with another create
      throw error;
    }
    this.events.emit('identity.user.created', new UserCreatedEvent(user.id));
    return toUserDto(user);
  }

  async update(id: string, dto: UpdateUserDto): Promise<UserDto> {
    const user = await this.users.findByIdOrThrow(id);
    const demotes = dto.role !== undefined && dto.role !== 'admin';
    const deactivates = dto.isActive === false;
    if (user.role === 'admin' && user.isActive && (demotes || deactivates)) {
      await this.assertAnotherAdmin();
    }
    const updated = await this.users.update(id, {
      name: dto.name?.trim(),
      role: dto.role,
      isActive: dto.isActive,
    });
    if (dto.role !== undefined && dto.role !== user.role) {
      this.events.emit(
        'identity.user.roleChanged',
        new UserRoleChangedEvent(id, user.role, dto.role),
      );
    }
    if (deactivates && user.isActive) {
      await this.sessions.revokeAllForUser(id, new Date());
      this.events.emit('identity.user.deactivated', new UserDeactivatedEvent(id));
    }
    return toUserDto(updated);
  }

  async remove(caller: AuthUser, id: string): Promise<void> {
    if (caller.id === id) {
      throw new AppException('USER_SELF_DELETE', 'You cannot delete your own account', 409);
    }
    const user = await this.users.findByIdOrThrow(id);
    if (user.role === 'admin' && user.isActive) await this.assertAnotherAdmin();
    await this.users.softDelete(id);
    await this.sessions.revokeAllForUser(id, new Date());
    this.events.emit('identity.user.deactivated', new UserDeactivatedEvent(id));
  }

  /** The user being changed is an active admin, so at least one other must remain. */
  private async assertAnotherAdmin(): Promise<void> {
    if ((await this.users.countActiveAdmins()) <= 1) throw lastAdmin();
  }

  private emailTaken(): AppException {
    return new AppException('USER_EMAIL_TAKEN', 'That email is already in use', 409);
  }
}
