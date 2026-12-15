import { Controller, Get, Global, INestApplication, Module } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { ApiCoreModule } from '../api-core.module';
import { configureApp } from '../configure-app';
import { Public } from './public.decorator';
import { AuthUser, TOKEN_VERIFIER } from './auth-user';
import { CurrentUser } from './current-user.decorator';
import { Roles } from './roles.decorator';
import { RequestContextService } from '../context/request-context.service';

@Controller('guarded')
class GuardedController {
  @Get()
  closed() {
    return 'secret';
  }
  @Public()
  @Get('open')
  open() {
    return 'hello';
  }
}

@Public()
@Controller('open-controller')
class OpenController {
  @Get()
  any() {
    return 'hello';
  }
}

describe('global auth guard', () => {
  let app: INestApplication;
  const get = (path: string) => request(app.getHttpServer()).get(`/api/v1/${path}`);

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({
      imports: [ApiCoreModule],
      controllers: [GuardedController, OpenController],
    }).compile();
    app = moduleRef.createNestApplication({ logger: false });
    configureApp(app);
    await app.init();
  });
  afterAll(() => app.close());

  it('refuses a route that is not marked @Public with the UNAUTHENTICATED envelope', async () => {
    const response = await get('guarded').expect(401);
    expect(response.body).toMatchObject({
      success: false,
      data: null,
      error: { code: 'UNAUTHENTICATED' },
    });
    expect(JSON.stringify(response.body)).not.toContain('secret');
  });

  it('refuses a token when no verifier is installed', async () => {
    await get('guarded').set('Authorization', 'Bearer anything').expect(401);
  });

  it.each(['guarded/open', 'open-controller'])('allows the public route %s', async (path) => {
    await get(path).expect(200);
  });
});

@Controller('roles')
class RolesController {
  @Get('viewer')
  viewer(@CurrentUser() user: AuthUser) {
    return { id: user.id, role: user.role, context: new RequestContextService().get()?.userId };
  }
  @Roles('editor')
  @Get('editor')
  editor() {
    return 'ok';
  }
  @Roles('admin')
  @Get('admin')
  admin() {
    return 'ok';
  }
}

describe('global auth guard with a token verifier', () => {
  let app: INestApplication;
  const ID = '00000000-0000-4000-8000-000000000001';
  const users: Record<string, AuthUser> = {
    'viewer-token': { id: ID, role: 'viewer', sessionId: 's' },
    'editor-token': { id: ID, role: 'editor', sessionId: 's' },
    'admin-token': { id: ID, role: 'admin', sessionId: 's' },
  };
  const as = (token: string, path: string) =>
    request(app.getHttpServer())
      .get(`/api/v1/roles/${path}`)
      .set('Authorization', `Bearer ${token}`);

  beforeAll(async () => {
    // Global, as the identity module is, so the guard in ApiCoreModule can see it.
    @Global()
    @Module({
      providers: [
        { provide: TOKEN_VERIFIER, useValue: { verify: (t: string) => users[t] ?? null } },
      ],
      exports: [TOKEN_VERIFIER],
    })
    class VerifierModule {}
    const moduleRef = await Test.createTestingModule({
      imports: [VerifierModule, ApiCoreModule],
      controllers: [RolesController],
    }).compile();
    app = moduleRef.createNestApplication({ logger: false });
    configureApp(app);
    await app.init();
  });
  afterAll(() => app.close());

  it('refuses a token the verifier does not know', async () => {
    const response = await as('forged', 'viewer').expect(401);
    expect(response.body.error.code).toBe('UNAUTHENTICATED');
  });

  it('lets any signed-in role through a route with no @Roles, and exposes the user', async () => {
    const response = await as('viewer-token', 'viewer').expect(200);
    expect(response.body.data).toEqual({ id: ID, role: 'viewer', context: ID });
  });

  it.each([
    ['viewer-token', 'editor', 403],
    ['editor-token', 'editor', 200],
    ['admin-token', 'editor', 200],
    ['viewer-token', 'admin', 403],
    ['editor-token', 'admin', 403],
    ['admin-token', 'admin', 200],
  ])('%s on a route needing %s gets %i', async (token, route, status) => {
    const response = await as(token, route).expect(status);
    if (status === 403) expect(response.body.error.code).toBe('FORBIDDEN');
  });
});
