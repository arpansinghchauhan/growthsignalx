import { defineConfig } from 'prisma/config';
import { migrationUrl } from './src/core/config/app-config';
import { readEnv } from './src/core/config/env';

export default defineConfig({
  schema: 'prisma/schema.prisma',
  migrations: { path: 'prisma/migrations' },
  datasource: { url: migrationUrl(readEnv()) },
});
