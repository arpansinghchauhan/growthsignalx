import type { ExecutionContext } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import type { AuthUser } from '../../../core/auth/auth-user';
import { CITY_SCOPE, CityScopeGuard } from '../../../core/auth/city-scope';
import type { AppException } from '../../../core/exceptions/app.exception';
import { UserRepository } from '../repositories/user.repository';
import { UserCityRoleRepository } from '../repositories/user-city-role.repository';
import { CityAccessService } from '../services/city-access.service';
import { CITY_IDS, FakeUserCityRoleRepository } from './fakes';

const tokenRoles = new Map<string, AuthUser['role']>();
const user = (role: AuthUser['role'], id = 'u1'): AuthUser => {
  tokenRoles.set(id, role);
  return { id, role, sessionId: 's1' };
};

describe('CityAccessService', () => {
  const roles = new FakeUserCityRoleRepository();
  // The account's role now. A user not listed here is an active user whose role is the one in the token.
  const accounts = new Map<string, { role: string; isActive: boolean }>();
  const users = {
    findById: async (id: string) => {
      const row = accounts.get(id);
      return row ? { id, ...row } : { id, role: tokenRoles.get(id) ?? 'editor', isActive: true };
    },
  };
  const access = new CityAccessService(
    roles as unknown as UserCityRoleRepository,
    users as unknown as UserRepository,
  );
  beforeEach(() => {
    accounts.clear();
    roles.assigned.clear();
    roles.assigned.set('u1', [CITY_IDS.kanpur]);
  });

  const failure = async (work: Promise<unknown>) =>
    (await work.then(
      () => null,
      (e: unknown) => e,
    )) as AppException | null;

  it('lets an editor act on an assigned city and refuses another with CITY_FORBIDDEN 403', async () => {
    await expect(access.assertAllowed(user('editor'), CITY_IDS.kanpur)).resolves.toBeUndefined();
    const error = await failure(access.assertAllowed(user('editor'), CITY_IDS.lucknow));
    expect(error).toMatchObject({ code: 'CITY_FORBIDDEN', status: 403 });
  });

  it('applies the same rule to a viewer', async () => {
    const error = await failure(access.assertAllowed(user('viewer'), CITY_IDS.lucknow));
    expect(error?.code).toBe('CITY_FORBIDDEN');
  });

  it('lets everyone see a state or national item (no city)', async () => {
    roles.assigned.clear();
    await expect(access.assertAllowed(user('editor'), null)).resolves.toBeUndefined();
  });

  it('lets an admin act on any city without assignments', async () => {
    roles.assigned.clear();
    await expect(access.assertAllowed(user('admin'), CITY_IDS.lucknow)).resolves.toBeUndefined();
  });

  it('refuses an editor with no assignment at all', async () => {
    const error = await failure(access.assertAllowed(user('editor', 'nobody'), CITY_IDS.kanpur));
    expect(error?.code).toBe('CITY_FORBIDDEN');
  });

  it('uses the role now, so a demoted admin loses every city at once', async () => {
    accounts.set('a1', { role: 'viewer', isActive: true });
    roles.assigned.clear();
    const error = await failure(access.assertAllowed(user('admin', 'a1'), CITY_IDS.lucknow));
    expect(error?.code).toBe('CITY_FORBIDDEN');
    expect(await access.visibleCityIds(user('admin', 'a1'))).toEqual([]);
  });

  it('refuses a deactivated user whatever the token says', async () => {
    accounts.set('a1', { role: 'admin', isActive: false });
    const error = await failure(access.assertAllowed(user('admin', 'a1'), CITY_IDS.kanpur));
    expect(error?.code).toBe('CITY_FORBIDDEN');
    expect(await access.visibleCityIds(user('admin', 'a1'))).toEqual([]);
  });

  it('limits a list to the assigned cities, and not at all for an admin', async () => {
    expect(await access.visibleCityIds(user('editor'))).toEqual([CITY_IDS.kanpur]);
    expect(await access.visibleCityIds(user('editor', 'nobody'))).toEqual([]);
    expect(await access.visibleCityIds(user('admin'))).toBeNull();
  });
});

describe('CityScopeGuard', () => {
  const reflector = { getAllAndOverride: jest.fn() } as unknown as Reflector;
  const handler = () => undefined;
  const contextFor = (request: object) =>
    ({
      getHandler: () => handler,
      getClass: () => class {},
      switchToHttp: () => ({ getRequest: () => request }),
    }) as unknown as ExecutionContext;
  const scope = (value: unknown) =>
    (reflector.getAllAndOverride as jest.Mock).mockReturnValue(value);
  const access = { assertAllowed: jest.fn(), visibleCityIds: jest.fn() };

  beforeEach(() => jest.clearAllMocks());

  it('reads its configuration from the route metadata', () => {
    expect(CITY_SCOPE).toBe('auth:cityScope');
  });

  it('passes a route that has no city scope', async () => {
    scope(undefined);
    await expect(new CityScopeGuard(reflector, access).canActivate(contextFor({}))).resolves.toBe(
      true,
    );
  });

  it('asks the access rules about the named city and lets their error through', async () => {
    scope({ source: 'params', key: 'cityId' });
    const request = { user: user('editor'), params: { cityId: 'c1' } };
    await new CityScopeGuard(reflector, access).canActivate(contextFor(request));
    expect(access.assertAllowed).toHaveBeenCalledWith(request.user, 'c1');

    access.assertAllowed.mockRejectedValueOnce(new Error('CITY_FORBIDDEN'));
    await expect(
      new CityScopeGuard(reflector, access).canActivate(contextFor(request)),
    ).rejects.toThrow('CITY_FORBIDDEN');
  });

  it('in required mode refuses a request naming no city, except for an admin', async () => {
    scope({ source: 'query', key: 'cityId', required: true });
    await expect(
      new CityScopeGuard(reflector, access).canActivate(
        contextFor({ user: user('editor'), query: {} }),
      ),
    ).rejects.toMatchObject({ code: 'CITY_REQUIRED', status: 400 });
    await expect(
      new CityScopeGuard(reflector, access).canActivate(
        contextFor({ user: user('viewer'), query: { cityId: '' } }),
      ),
    ).rejects.toMatchObject({ code: 'CITY_REQUIRED' });
    await expect(
      new CityScopeGuard(reflector, access).canActivate(
        contextFor({ user: user('admin'), query: {} }),
      ),
    ).resolves.toBe(true);
  });

  it('without required mode a request naming no city still passes', async () => {
    scope({ source: 'query', key: 'cityId' });
    await expect(
      new CityScopeGuard(reflector, access).canActivate(
        contextFor({ user: user('editor'), query: {} }),
      ),
    ).resolves.toBe(true);
  });

  it('refuses a scoped route that has no signed-in user', async () => {
    scope({ source: 'params', key: 'cityId' });
    await expect(
      new CityScopeGuard(reflector, access).canActivate(contextFor({ params: { cityId: 'c' } })),
    ).rejects.toMatchObject({ code: 'UNAUTHENTICATED', status: 401 });
  });

  it('refuses when no access rules are installed, rather than letting everyone through', async () => {
    scope({ source: 'params', key: 'cityId' });
    await expect(
      new CityScopeGuard(reflector).canActivate(
        contextFor({ user: user('editor'), params: { cityId: 'c' } }),
      ),
    ).rejects.toMatchObject({ code: 'CITY_FORBIDDEN', status: 403 });
  });

  it('rejects a city given as a list or object, which could dodge the check', async () => {
    scope({ source: 'query', key: 'cityId' });
    await expect(
      new CityScopeGuard(reflector, access).canActivate(
        contextFor({ user: user('editor'), query: { cityId: ['c1', 'c2'] } }),
      ),
    ).rejects.toMatchObject({ code: 'VALIDATION_FAILED', status: 400 });
    expect(access.assertAllowed).not.toHaveBeenCalled();
  });
});
