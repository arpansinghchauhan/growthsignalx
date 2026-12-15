import { Logger } from '@nestjs/common';
import { RequestContextService } from '../context/request-context.service';
import { JsonLogger } from './json-logger';

function capture() {
  const lines: string[] = [];
  const logger = new JsonLogger((line) => lines.push(line));
  return { logger, lines, last: () => JSON.parse(lines.at(-1)!) as Record<string, unknown> };
}

describe('JsonLogger', () => {
  it('writes one JSON line with every required field', () => {
    const { logger, lines, last } = capture();
    logger.log('hello\nworld', 'Boot');
    expect(lines).toHaveLength(1);
    expect(lines[0]).not.toContain('\n');
    expect(last()).toEqual({
      timestamp: expect.stringMatching(/^\d{4}-\d\d-\d\dT.*Z$/),
      level: 'info',
      message: 'hello\nworld',
      context: 'Boot',
      requestId: null,
      traceId: null,
      userId: null,
      jobName: null,
    });
  });

  it('adds the ids of the current request or job', () => {
    const { logger, last } = capture();
    new RequestContextService().run({ jobName: 'score', userId: 'u1' }, () => logger.warn('x'));
    expect(last()).toMatchObject({ level: 'warn', jobName: 'score', userId: 'u1' });
    expect(last().requestId).toEqual(expect.any(String));
    expect(last().traceId).toEqual(expect.any(String));
  });

  it('keeps the stack and context of errors logged through the Nest Logger', () => {
    const { logger, last } = capture();
    Logger.overrideLogger(logger);
    const error = new Error('boom');
    new Logger('Records').error('failed', error.stack);
    expect(last()).toMatchObject({ level: 'error', message: 'failed', context: 'Records' });
    expect(last().stack).toContain('Error: boom');
    Logger.overrideLogger(false);
  });

  it('merges structured fields from an object message', () => {
    const { logger, last } = capture();
    logger.log({ message: 'request completed', status: 200 }, 'http');
    expect(last()).toMatchObject({ message: 'request completed', status: 200, context: 'http' });
  });

  it('never writes a database connection string', () => {
    const { logger, lines } = capture();
    logger.error('cannot reach postgresql://admin:s3cret@db.example/app?sslmode=require now');
    logger.error('failed', 'Error: postgres://u:p@h/db\n    at x');
    expect(lines.join()).not.toMatch(/s3cret|u:p@/);
    expect(lines[0]).toContain('[redacted] now');
  });
});
