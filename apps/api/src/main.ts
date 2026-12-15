import 'reflect-metadata';
import { Logger } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { AppModule } from './app.module';
import { run } from './bootstrap';
import { AppConfig } from './core/config/app-config';
import { APP_CONFIG } from './core/config/config.module';

run('api', async () => {
  const app = await NestFactory.create(AppModule, { abortOnError: false });
  app.setGlobalPrefix('api/v1');
  app.enableShutdownHooks();
  const { port } = app.get<AppConfig>(APP_CONFIG);
  await app.listen(port);
  new Logger('api').log(`api ready on port ${port}`);
});
