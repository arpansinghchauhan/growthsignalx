import { Injectable } from '@nestjs/common';
import { EventEmitter2 } from '@nestjs/event-emitter';
import type { AuthUser } from '../../../core/auth/auth-user';
import type { User } from '../../../core/database/generated/client';
import { AppException } from '../../../core/exceptions/app.exception';
import { RequestContextService } from '../../../core/context/request-context.service';
import type { Page } from '../../../core/database/base.repository';
import { CitiesService } from '../../cities/services/cities.service';
import { AuditService } from '../../audit/services/audit.service';
import type {
  CreateUserDto,
  ListUsersQueryDto,
  SetUserCitiesDto,
  UpdateUserDto,
  UserCitiesDto,
} from '../dto/user-admin.dto';
import { toUserDto, UserDto } from '../dto/user.dto';
import {
  UserCreatedEvent,
  UserDeactivatedEvent,
  UserRoleChangedEvent,
} from '../events/user-events';
import { SessionRepository } from '../repositories/session.repository';
import { UserCityRoleRepository } from '../repositories/user-city-role.repository';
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
    private readonly cityRoles: UserCityRoleRepository,
    private readonly cities: CitiesService,
    private readonly audit: AuditService,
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
    const created = toUserDto(user);
    this.audit.capture({ entityType: 'User', entityId: user.id, after: created });
    return created;
  }

  async update(id: string, dto: UpdateUserDto): Promise<UserDto> {
    const user = await this.users.findByIdOrThrow(id);
    const before = toUserDto(user); // taken now: the row may be updated in place
    const previousRole = user.role;
    const wasActive = user.isActive;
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
    if (dto.role !== undefined && dto.role !== previousRole) {
      this.events.emit(
        'identity.user.roleChanged',
        new UserRoleChangedEvent(id, previousRole, dto.role),
      );
      // A demoted (or promoted) user must sign in again: refresh tokens issued under the old role die now.
      // City rights are read from the current role on every call (CityAccessService), so they end at once.
      await this.sessions.revokeAllForUser(id, new Date());
    }
    if (deactivates && wasActive) {
      await this.sessions.revokeAllForUser(id, new Date());
      this.events.emit('identity.user.deactivated', new UserDeactivatedEvent(id));
    }
    const after = toUserDto(updated);
    this.audit.capture({ entityType: 'User', entityId: id, before, after });
    return after;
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
    this.audit.capture({ entityType: 'User', entityId: id, before: toUserDto(user), after: null });
  }

  /** Replaces the cities an editor or viewer may work on. Admins are global and take none. */
  async setCities(id: string, dto: SetUserCitiesDto): Promise<UserCitiesDto> {
    const user = await this.users.findByIdOrThrow(id);
    if (user.role === 'admin') {
      throw new AppException(
        'USER_CITIES_NOT_APPLICABLE',
        'An admin works on every city; assign cities to an editor or viewer',
        409,
      );
    }
    const slugs = [...new Set(dto.citySlugs)].sort();
    const ids = await this.cities.idsBySlugs(slugs);
    const unknown = slugs.filter((slug) => !ids.has(slug));
    if (unknown.length) {
      throw new AppException('NOT_FOUND', 'City not found', 404, { citySlugs: unknown });
    }
    const cityIds = slugs.map((slug) => ids.get(slug) as string);
    // The previous slugs are read inside the same transaction as the replacement, so two concurrent
    // calls cannot record a wrong "before". A city removed in between becomes 404, not 500.
    let previous: string[];
    try {
      previous = await this.cityRoles.replaceForUser(id, cityIds);
    } catch (error) {
      if ((error as { code?: string } | null)?.code === 'P2003') {
        throw new AppException('NOT_FOUND', 'City not found', 404, { citySlugs: slugs });
      }
      throw error;
    }
    const before = [...(await this.cities.slugsByIds(previous)).values()].sort();
    this.audit.capture({
      entityType: 'User',
      entityId: id,
      before: { citySlugs: before },
      after: { citySlugs: slugs },
    });
    return { userId: id, citySlugs: slugs };
  }

  /** The user being changed is an active admin, so at least one other must remain. */
  private async assertAnotherAdmin(): Promise<void> {
    if ((await this.users.countActiveAdmins()) <= 1) throw lastAdmin();
  }

  private emailTaken(): AppException {
    return new AppException('USER_EMAIL_TAKEN', 'That email is already in use', 409);
  }
}
