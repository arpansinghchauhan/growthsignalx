import { Global, Module } from '@nestjs/common';
import { loadConfig } from './app-config';
import { findRepoRoot, readEnv } from './env';

export const APP_CONFIG = Symbol('APP_CONFIG');

@Global()
@Module({
  providers: [{ provide: APP_CONFIG, useFactory: () => loadConfig(readEnv(), findRepoRoot()) }],
  exports: [APP_CONFIG],
})
export class ConfigModule {}
