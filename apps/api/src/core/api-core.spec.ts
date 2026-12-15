import {
  Body,
  ConflictException,
  Controller,
  Get,
  HttpException,
  INestApplication,
  Logger,
  Post,
  StreamableFile,
} from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { IsString } from 'class-validator';
import request from 'supertest';
import { ApiCoreModule } from './api-core.module';
import { Public } from './auth/public.decorator';
import { configureApp } from './configure-app';
import { RequestContextService } from './context/request-context.service';
import { AppException } from './exceptions/app.exception';
import { JsonLogger } from './logging/json-logger';

class NameDto {
  @IsString()
  name!: string;
}

@Public()
@Controller('probe')
class ProbeController {
  private readonly logger = new Logger('Probe');
  private readonly context = new RequestContextService();

  @Get()
  ok() {
    this.logger.log('handling');
    return { hello: 'world' };
  }
  @Get('nothing')
  nothing() {}
  @Get('file')
  file() {
    return new StreamableFile(Buffer.from('raw'), { type: 'text/plain' });
  }
  @Get('app-error')
  appError() {
    throw new AppException('RECORD_PUBLISH_GATE_FAILED', 'Not verified', 422, { field: 'date' });
  }
  @Get('conflict')
  conflict() {
    throw new ConflictException('Already exists');
  }
  @Get('teapot')
  teapot() {
    throw new HttpException('No coffee', 418);
  }
  @Get('crash')
  crash() {
    throw new Error('password=hunter2 leaked from a library');
  }
  @Get('upstream')
  upstream() {
    // An SDK error from a third-party API carries that API's status.
    throw Object.assign(new Error('invalid x-api-key hunter2'), { status: 401 });
  }
  @Post()
  async create(@Body() body: NameDto) {
    await new Promise((done) => setImmediate(done));
    return { name: body.name, requestId: this.context.get()?.requestId };
  }
}

const lines: string[] = [];
const entries = () => lines.map((line) => JSON.parse(line) as Record<string, unknown>);

describe('API core', () => {
  let app: INestApplication;
  const http = () => request(app.getHttpServer());

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({
      imports: [ApiCoreModule],
      controllers: [ProbeController],
    }).compile();
    app = moduleRef.createNestApplication();
    app.useLogger(new JsonLogger((line) => lines.push(line)));
    configureApp(app);
    await app.init();
  });
  afterAll(async () => {
    await app.close();
    Logger.overrideLogger(false);
  });
  beforeEach(() => (lines.length = 0));

  const meta = { requestId: expect.any(String), traceId: expect.any(String) };

  it('wraps a successful result in the envelope', async () => {
    const response = await http().get('/api/v1/probe').expect(200);
    expect(response.body).toEqual({ success: true, message: 'OK', data: { hello: 'world' }, meta });
  });

  it('uses null data when a handler returns nothing', async () => {
    const response = await http().get('/api/v1/probe/nothing').expect(200);
    expect(response.body).toMatchObject({ success: true, data: null });
  });

  it('does not wrap a file', async () => {
    const response = await http().get('/api/v1/probe/file').expect(200);
    expect(response.text).toBe('raw');
  });

  it.each(['/api/v1/does-not-exist', '/outside-the-prefix'])(
    'answers %s with the NOT_FOUND envelope',
    async (path) => {
      const response = await http().get(path).expect(404);
      expect(response.body).toEqual({
        success: false,
        message: expect.any(String),
        data: null,
        meta,
        error: { code: 'NOT_FOUND', details: {} },
      });
    },
  );

  it.each([
    ['app-error', 422, 'RECORD_PUBLISH_GATE_FAILED', 'Not verified', { field: 'date' }],
    ['conflict', 409, 'CONFLICT', 'Already exists', {}],
    ['teapot', 418, 'BAD_REQUEST', 'No coffee', {}],
    ['crash', 500, 'INTERNAL', 'Unexpected error', {}],
    ['upstream', 500, 'INTERNAL', 'Unexpected error', {}],
  ])('maps %s to %i %s', async (path, status, code, message, details) => {
    const response = await http().get(`/api/v1/probe/${path}`).expect(status);
    expect(response.body).toMatchObject({ success: false, message, error: { code, details } });
    expect(JSON.stringify(response.body)).not.toContain('hunter2');
  });

  it('logs an unexpected error with its stack and the request id of the response', async () => {
    const response = await http().get('/api/v1/probe/crash');
    const logged = entries().find((entry) => entry.level === 'error');
    expect(logged).toMatchObject({ requestId: response.body.meta.requestId });
    expect(logged?.stack).toContain('ProbeController');
  });

  it('validates DTOs and reports the failures', async () => {
    const response = await http().post('/api/v1/probe').send({ name: 5, extra: 1 }).expect(400);
    expect(response.body.error.code).toBe('VALIDATION_FAILED');
    expect(response.body.error.details.errors).toEqual(
      expect.arrayContaining(['name must be a string', 'property extra should not exist']),
    );
  });

  it('answers malformed JSON with VALIDATION_FAILED', async () => {
    const response = await http()
      .post('/api/v1/probe')
      .set('Content-Type', 'application/json')
      .send('{"name":')
      .expect(400);
    expect(response.body).toMatchObject({ error: { code: 'VALIDATION_FAILED' }, meta });
  });

  it('keeps the request context after the body is read and across awaits', async () => {
    const response = await http().post('/api/v1/probe').send({ name: 'x' }).expect(201);
    expect(response.body.data.requestId).toBe(response.body.meta.requestId);
  });

  it('logs only JSON lines that carry the request id that produced them', async () => {
    const response = await http().get('/api/v1/probe?token=secret-value');
    const { requestId } = response.body.meta;
    expect(entries().length).toBeGreaterThanOrEqual(2);
    for (const entry of entries()) expect(entry.requestId).toBe(requestId);
    expect(entries().at(-1)).toMatchObject({
      message: 'request completed',
      method: 'GET',
      path: '/api/v1/probe',
      status: 200,
      durationMs: expect.any(Number),
    });
    expect(lines.join()).not.toContain('secret-value');
  });
});
