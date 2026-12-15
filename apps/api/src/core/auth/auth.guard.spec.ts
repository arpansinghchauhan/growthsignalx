import { Controller, Get, INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { ApiCoreModule } from '../api-core.module';
import { configureApp } from '../configure-app';
import { Public } from './public.decorator';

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

  it('refuses it even when the caller sends a token, until Feature002 can check one', async () => {
    await get('guarded').set('Authorization', 'Bearer anything').expect(401);
  });

  it.each(['guarded/open', 'open-controller'])('allows the public route %s', async (path) => {
    await get(path).expect(200);
  });
});
