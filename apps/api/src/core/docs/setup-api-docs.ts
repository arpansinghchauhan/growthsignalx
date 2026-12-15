import { INestApplication } from '@nestjs/common';
import { DocumentBuilder, SwaggerModule } from '@nestjs/swagger';
import { NodeEnv } from '../config/app-config';

/**
 * OpenAPI at `/api/docs` (JSON at `/api/docs-json`), never in production. Call it after
 * `configureApp`, so the documented paths carry the prefix.
 */
export function setupApiDocs(app: INestApplication, nodeEnv: NodeEnv): void {
  if (nodeEnv === 'production') return;
  const config = new DocumentBuilder().setTitle('API').setVersion('1').build();
  SwaggerModule.setup('api/docs', app, () => SwaggerModule.createDocument(app, config), {
    // Stops the page from sending the document to an online validator.
    swaggerOptions: { validatorUrl: null },
  });
}
