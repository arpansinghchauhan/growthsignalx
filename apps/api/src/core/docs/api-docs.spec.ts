import { Controller, Get, INestApplication } from '@nestjs/common';
import { ApiProperty } from '@nestjs/swagger';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { ApiCoreModule } from '../api-core.module';
import { Public } from '../auth/public.decorator';
import { NodeEnv } from '../config/app-config';
import { configureApp } from '../configure-app';
import { ApiEnvelope } from './api-envelope.decorator';
import { setupApiDocs } from './setup-api-docs';

class ThingDto {
  @ApiProperty()
  name!: string;
}

@Public()
@Controller('things')
class ThingController {
  @Get()
  @ApiEnvelope(ThingDto)
  one(): ThingDto {
    return { name: 'x' };
  }
}

async function createApp(nodeEnv: NodeEnv): Promise<INestApplication> {
  const moduleRef = await Test.createTestingModule({
    imports: [ApiCoreModule],
    controllers: [ThingController],
  }).compile();
  const app = moduleRef.createNestApplication({ logger: false });
  configureApp(app);
  setupApiDocs(app, nodeEnv);
  await app.init();
  return app;
}

describe('API docs', () => {
  // Loading Swagger for the first app can take longer than 5 s on a busy machine.
  jest.setTimeout(30_000);

  it.each(['development', 'test'] as const)('are served in %s', async (nodeEnv) => {
    const app = await createApp(nodeEnv);
    const page = await request(app.getHttpServer()).get('/api/docs').expect(200);
    expect(page.text).toContain('swagger-ui');
    const { body } = await request(app.getHttpServer()).get('/api/docs-json').expect(200);
    const ok = body.paths['/api/v1/things'].get.responses['200'];
    expect(ok.content['application/json'].schema.properties).toMatchObject({
      success: { type: 'boolean' },
      message: { type: 'string' },
      data: { $ref: '#/components/schemas/ThingDto' },
    });
    expect(body.components.schemas.ThingDto.properties).toEqual({ name: { type: 'string' } });
    await app.close();
  });

  it.each(['/api/docs', '/api/docs-json', '/api/docs-yaml', '/api/docs/swagger-ui-init.js'])(
    'are not served at %s in production',
    async (path) => {
      const app = await createApp('production');
      await request(app.getHttpServer()).get(path).expect(404);
      await app.close();
    },
  );
});
