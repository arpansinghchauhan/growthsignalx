import { Injectable } from '@nestjs/common';
import type { AuthUser } from '../../../core/auth/auth-user';
import type { CityAccess } from '../../../core/auth/city-scope';
import { AppException } from '../../../core/exceptions/app.exception';
import { UserCityRoleRepository } from '../repositories/user-city-role.repository';

/**
 * Which cities a signed-in user may work on (ADR-0009). Admins may work on all of them; editors and
 * viewers only on their assigned ones, plus state and national items (no city). The assignment is
 * read from the database on every call, so removing a city takes effect at once, even while the
 * user's access token is still valid.
 */
@Injectable()
export class CityAccessService implements CityAccess {
  constructor(private readonly roles: UserCityRoleRepository) {}

  async assertAllowed(user: AuthUser, cityId: string | null): Promise<void> {
    if (cityId === null || user.role === 'admin') return;
    const assigned = await this.roles.activeCityIds(user.id);
    if (!assigned.includes(cityId)) {
      throw new AppException('CITY_FORBIDDEN', 'You may not work on this city', 403);
    }
  }

  async visibleCityIds(user: AuthUser): Promise<string[] | null> {
    return user.role === 'admin' ? null : this.roles.activeCityIds(user.id);
  }
}
