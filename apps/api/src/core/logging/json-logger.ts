import { LoggerService } from '@nestjs/common';
import { RequestContextService } from '../context/request-context.service';

type Level = 'debug' | 'info' | 'warn' | 'error' | 'fatal';

const CONNECTION_STRING = /postgres(?:ql)?:\/\/[^\s"'\\]+/g;
const STACK = /\n\s+at /;

/** One JSON object per line, with the ids of the running request or job (ENGINEERING_STANDARDS §8). */
export class JsonLogger implements LoggerService {
  private readonly context = new RequestContextService();

  constructor(
    private readonly write: (line: string) => void = (line) => process.stdout.write(`${line}\n`),
  ) {}

  log(message: unknown, ...params: unknown[]): void {
    this.emit('info', message, params);
  }
  error(message: unknown, ...params: unknown[]): void {
    this.emit('error', message, params);
  }
  warn(message: unknown, ...params: unknown[]): void {
    this.emit('warn', message, params);
  }
  debug(message: unknown, ...params: unknown[]): void {
    this.emit('debug', message, params);
  }
  verbose(message: unknown, ...params: unknown[]): void {
    this.emit('debug', message, params);
  }
  fatal(message: unknown, ...params: unknown[]): void {
    this.emit('fatal', message, params);
  }

  /** Nest passes an optional stack and then the logger's context after the message. */
  private emit(level: Level, message: unknown, params: unknown[]): void {
    const strings = params.filter((param): param is string => typeof param === 'string');
    const stack = strings.find((param) => STACK.test(param));
    const context = strings.filter((param) => param !== stack).at(-1);
    const current = this.context.get();
    const line = JSON.stringify({
      timestamp: new Date().toISOString(),
      level,
      ...this.describe(message),
      context,
      stack: stack ?? (message instanceof Error ? message.stack : undefined),
      requestId: current?.requestId ?? null,
      traceId: current?.traceId ?? null,
      userId: current?.userId ?? null,
      jobName: current?.jobName ?? null,
    });
    this.write(line.replace(CONNECTION_STRING, '[redacted]'));
  }

  private describe(message: unknown): object {
    if (message instanceof Error) return { message: message.message };
    if (typeof message === 'object' && message !== null) return message;
    return { message: String(message) };
  }
}
