import { INestApplication } from '@nestjs/common';
import { requestContext } from './context/request-context.middleware';

/** HTTP setup shared by main.ts and the HTTP tests. Call it before the app is initialised. */
export function configureApp(app: INestApplication): void {
  app.setGlobalPrefix('api/v1');
  app.use(requestContext());
}
