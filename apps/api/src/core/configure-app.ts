import { INestApplication } from '@nestjs/common';
import { requestContext } from './context/request-context.middleware';

/** The version prefix of every route; the edition guard builds its route pattern from it. */
export const API_PREFIX = 'api/v1';

/** HTTP setup shared by main.ts and the HTTP tests. Call it before the app is initialised. */
export function configureApp(app: INestApplication): void {
  app.setGlobalPrefix(API_PREFIX);
  app.use(requestContext());
}
