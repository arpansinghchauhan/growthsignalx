import { RequestContextService } from './request-context.service';

const context = new RequestContextService();

describe('RequestContextService', () => {
  it('has no context outside a request or job', () => {
    expect(context.get()).toBeUndefined();
  });

  it('gives each run its own requestId and traceId, across awaits', async () => {
    const seen = await Promise.all(
      [1, 2].map(() =>
        context.run({}, async () => {
          await new Promise((done) => setImmediate(done));
          return context.get()!;
        }),
      ),
    );
    expect(seen[0]!.requestId).toMatch(/^[0-9a-f-]{36}$/);
    expect(seen[0]!.requestId).not.toBe(seen[1]!.requestId);
    expect(seen[0]!.traceId).toBeTruthy();
  });

  it('carries the job name and user for jobs', () => {
    context.run({ jobName: 'fetch', userId: 'u1' }, () => {
      expect(context.get()).toMatchObject({ jobName: 'fetch', userId: 'u1' });
    });
  });
});
