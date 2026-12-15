import { Logger, Type } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { JsonLogger } from './core/logging/json-logger';

/** JSON logs from the first line, including startup failures and Node's own warnings. */
function useJsonLogs(): void {
  Logger.overrideLogger(new JsonLogger());
  process.removeAllListeners('warning');
  process.on('warning', (warning) => new Logger('node').warn(warning.message));
}

export function run(name: string, start: () => Promise<void>): void {
  useJsonLogs();
  start().catch((error: Error) => {
    new Logger(name).error(`${name} failed to start: ${error.message}`, error.stack);
    process.exit(1);
  });
}

/** Boots a process that has no HTTP server: the worker and the scheduler. */
export function runStandalone(name: string, module: Type): void {
  run(name, async () => {
    const app = await NestFactory.createApplicationContext(module, { abortOnError: false });
    app.enableShutdownHooks();
    new Logger(name).log(`${name} ready`);
  });
}
