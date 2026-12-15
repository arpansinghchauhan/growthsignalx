import { join } from 'node:path';
import { Controller, Get, INestApplication, Logger } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { ApiCoreModule } from '../../../core/api-core.module';
import { Public } from '../../../core/auth/public.decorator';
import { APP_CONFIG, ConfigModule } from '../../../core/config/config.module';
import { findRepoRoot } from '../../../core/config/env';
import { configureApp } from '../../../core/configure-app';
import { PrismaService } from '../../../core/database/prisma.service';
import { setupApiDocs } from '../../../core/docs/setup-api-docs';
import { CitiesModule } from '../../cities/cities.module';
import { CityRepository } from '../../cities/repositories/city.repository';
import { FakeCityRepository } from '../../cities/tests/fake-city.repository';
import { EditionsModule } from '../editions.module';
import { EditionRepository } from '../repositories/edition.repository';
import { FakeEditionRepository } from './fake-edition.repository';

/** Stands for a later feature's public route, which asks for nothing itself. */
@Public()
@Controller()
class LaterController {
  @Get('public/:city/things')
  things() {
    return [];
  }

  @Get('republic')
  other() {
    return [];
  }
}

describe('public API: cities and editions', () => {
  let app: INestApplication;
  const get = (path: string, edition?: string) => {
    const call = request(app.getHttpServer()).get(`/api/v1${path}`);
    return edition === undefined ? call : call.set('X-Edition', edition);
  };

  beforeAll(async () => {
    Logger.overrideLogger(false);
    // The real module graph; only the tables are in memory.
    const moduleRef = await Test.createTestingModule({
      imports: [ConfigModule, ApiCoreModule, CitiesModule, EditionsModule],
      controllers: [LaterController],
    })
      .overrideProvider(APP_CONFIG)
      .useValue({ configDir: join(findRepoRoot(), 'config') })
      .overrideProvider(PrismaService)
      .useValue({})
      .overrideProvider(CityRepository)
      .useValue(new FakeCityRepository())
      .overrideProvider(EditionRepository)
      .useValue(new FakeEditionRepository())
      .compile();
    app = moduleRef.createNestApplication();
    configureApp(app);
    setupApiDocs(app, 'test');
    await app.init();
  });
  afterAll(() => app.close());

  it('lists the cities with status and centre, in order, in the envelope', async () => {
    const { body } = await get('/public/cities', 'jaankar-bano').expect(200);
    expect(body).toMatchObject({ success: true, meta: { requestId: expect.any(String) } });
    expect(body.data).toEqual([
      expect.objectContaining({
        slug: 'kanpur',
        status: 'live',
        centre: { lat: 26.4499, lng: 80.3319 },
      }),
      expect.objectContaining({ slug: 'lucknow', status: 'coming_soon' }),
    ]);
  });

  it.each([
    ['/public/cities', undefined],
    ['/public/cities', ''],
    ['/public/cities', 'unknown'],
    ['/public/kanpur/things', undefined],
  ])('refuses %s with X-Edition %j', async (path, edition) => {
    const { body } = await get(path, edition).expect(400);
    expect(body.error.code).toBe('EDITION_REQUIRED');
  });

  it('accepts a later public route with a valid edition, and leaves other routes alone', async () => {
    await get('/public/kanpur/things', 'growthsignalx').expect(200);
    await get('/republic').expect(200);
  });

  it('resolves a host without an X-Edition header', async () => {
    const { body } = await get('/public/editions/resolve?host=growthsignalx.com').expect(200);
    expect(body.data).toMatchObject({ slug: 'growthsignalx', defaultLanguage: 'en' });
  });

  it('gives an unknown host the default edition', async () => {
    const { body } = await get('/public/editions/resolve?host=unknown.example').expect(200);
    expect(body.data.slug).toBe('jaankar-bano');
  });

  it.each(['', '?host=', `?host=${'a'.repeat(261)}`, '?host=a.com&host=b.com'])(
    'rejects the resolve query "%s"',
    async (query) => {
      const { body } = await get(`/public/editions/resolve${query}`).expect(400);
      expect(body.error.code).toBe('VALIDATION_FAILED');
    },
  );

  it('documents both endpoints', async () => {
    const { body } = await request(app.getHttpServer()).get('/api/docs-json').expect(200);
    expect(Object.keys(body.paths)).toEqual(
      expect.arrayContaining(['/api/v1/public/cities', '/api/v1/public/editions/resolve']),
    );
  });
});
