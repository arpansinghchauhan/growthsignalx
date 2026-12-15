import { INestApplication, Logger } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { ApiCoreModule } from '../../../core/api-core.module';
import { APP_CONFIG, ConfigModule } from '../../../core/config/config.module';
import { configureApp } from '../../../core/configure-app';
import { setupApiDocs } from '../../../core/docs/setup-api-docs';
import { PrismaService } from '../../../core/database/prisma.service';
import { QueueService } from '../../../core/queue/queue.service';
import { HealthModule } from '../health.module';
import { HealthService } from '../services/health.service';

describe('GET /api/v1/health', () => {
  const query = jest.fn<Promise<unknown>, []>();
  const ping = jest.fn<Promise<boolean>, []>();
  let app: INestApplication;

  beforeAll(async () => {
    Logger.overrideLogger(false);
    // The real module graph; only the database client and the queue connection are stubbed.
    const moduleRef = await Test.createTestingModule({
      imports: [ConfigModule, ApiCoreModule, HealthModule],
    })
      .overrideProvider(APP_CONFIG)
      .useValue({ port: 3001, databaseUrl: 'postgresql://u:p@localhost/x', storage: {} })
      .overrideProvider(PrismaService)
      .useValue({ $queryRaw: query })
      .overrideProvider(QueueService)
      .useValue({ ping })
      .compile();
    app = moduleRef.createNestApplication();
    configureApp(app);
    setupApiDocs(app, 'test');
    await app.init();
  });
  afterAll(() => app.close());
  beforeEach(() => {
    query.mockReset().mockResolvedValue([{ '?column?': 1 }]);
    ping.mockReset().mockResolvedValue(true);
  });

  const get = (status: number) => request(app.getHttpServer()).get('/api/v1/health').expect(status);

  it('returns 200 and the success envelope with db and queue ok', async () => {
    const response = await get(200);
    expect(response.body).toMatchObject({
      success: true,
      data: { status: 'ok', db: 'ok', queue: 'ok' },
      meta: { requestId: expect.any(String), traceId: expect.any(String) },
    });
  });

  it('answers 503 with the same envelope body when the database is down', async () => {
    query.mockRejectedValue(new Error('down'));
    expect((await get(503)).body).toMatchObject({
      success: true,
      message: 'OK',
      data: { status: 'degraded', db: 'error', queue: 'ok' },
      meta: { requestId: expect.any(String), traceId: expect.any(String) },
    });
  });

  it('answers 503 when the queue is down', async () => {
    ping.mockResolvedValue(false);
    expect((await get(503)).body.data).toEqual({ status: 'degraded', db: 'ok', queue: 'error' });
  });

  it('answers 503 when both are down', async () => {
    query.mockRejectedValue(new Error('down'));
    ping.mockRejectedValue(new Error('down'));
    expect((await get(503)).body.data).toEqual({ status: 'degraded', db: 'error', queue: 'error' });
  });

  it('is documented with both status codes', async () => {
    const { body } = await request(app.getHttpServer()).get('/api/docs-json').expect(200);
    expect(Object.keys(body.paths['/api/v1/health'].get.responses)).toEqual(['200', '503']);
  });

  it('does not hang when a check never answers', async () => {
    query.mockReturnValue(new Promise(() => {}));
    jest.useFakeTimers();
    const result = app.get(HealthService).check();
    await jest.advanceTimersByTimeAsync(5000);
    await expect(result).resolves.toMatchObject({ db: 'error' });
    jest.useRealTimers();
  });
});
