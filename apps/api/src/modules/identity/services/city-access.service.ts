import { Injectable } from '@nestjs/common';
import type { AuthUser } from '../../../core/auth/auth-user';
import type { CityAccess } from '../../../core/auth/city-scope';
import { AppException } from '../../../core/exceptions/app.exception';
import { UserRepository } from '../repositories/user.repository';
import { UserCityRoleRepository } from '../repositories/user-city-role.repository';

/**
 * Which cities a signed-in user may work on (ADR-0009). Admins may work on all of them; editors and
 * viewers only on their assigned ones, plus state and national items (no city). The assignment is
 * read from the database on every call, so removing a city takes effect at once, even while the
 * user's access token is still valid. The role is read the same way: an admin who was demoted keeps
 * the role in the token until it expires, but loses the right to every city at once.
 */
@Injectable()
export class CityAccessService implements CityAccess {
  constructor(
    private readonly roles: UserCityRoleRepository,
    private readonly users: UserRepository,
  ) {}

  /** The role now, not the one in the token; `null` when the account is gone or inactive. */
  private async currentRole(user: AuthUser): Promise<AuthUser['role'] | null> {
    const row = await this.users.findById(user.id);
    return row && row.isActive ? (row.role as AuthUser['role']) : null;
  }

  async assertAllowed(user: AuthUser, cityId: string | null): Promise<void> {
    const role = await this.currentRole(user);
    if (role === null)
      throw new AppException('CITY_FORBIDDEN', 'You may not work on this city', 403);
    if (cityId === null || role === 'admin') return;
    const assigned = await this.roles.activeCityIds(user.id);
    if (!assigned.includes(cityId)) {
      throw new AppException('CITY_FORBIDDEN', 'You may not work on this city', 403);
    }
  }

  async visibleCityIds(user: AuthUser): Promise<string[] | null> {
    const role = await this.currentRole(user);
    if (role === null) return [];
    return role === 'admin' ? null : this.roles.activeCityIds(user.id);
  }
}
