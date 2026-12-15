import { Logger } from '@nestjs/common';
import { RequestContext, RequestContextService } from '../context/request-context.service';
import { BaseJob, RetryPolicy } from './base-job';
import { QueueClient, QueueService, RawJob } from './queue.service';

interface Data {
  sourceKey: string;
}

class ProbeJob extends BaseJob<Data> {
  readonly name = 'probe.fetch';
  readonly retry: RetryPolicy = { retryLimit: 3, retryDelaySeconds: 30, retryBackoff: true };
  readonly handled: { data: Data; context?: RequestContext }[] = [];
  failure: Error | undefined;

  idempotencyKey(data: Data): string {
    return data.sourceKey;
  }

  async handle(data: Data): Promise<void> {
    this.handled.push({ data, context: new RequestContextService().get() });
    if (this.failure) throw this.failure;
  }
}

function fakeClient() {
  let worker: ((jobs: RawJob[]) => Promise<void>) | undefined;
  return {
    start: jest.fn(async () => {}),
    getQueues: jest.fn(async () => [] as unknown[]),
    stop: jest.fn(async () => {}),
    on: jest.fn(),
    createQueue: jest.fn(async () => {}),
    updateQueue: jest.fn(async () => {}),
    send: jest.fn(async (): Promise<string | null> => 'job-1'),
    work: jest.fn(async (_name: string, _options: object, handler: typeof worker) => {
      worker = handler;
      return 'worker-1';
    }),
    deliver: (job: RawJob) => worker!([job]),
  };
}

const delivered = (retryCount = 0): RawJob => ({
  id: 'job-1',
  data: { sourceKey: 'rbi_press' },
  retryCount,
  retryLimit: 3,
});

const retryOptions = { retryLimit: 3, retryDelay: 30, retryBackoff: true };

describe('jobs', () => {
  let client: ReturnType<typeof fakeClient>;
  let queue: QueueService;
  let job: ProbeJob;
  let logs: { log: jest.SpyInstance; error: jest.SpyInstance };

  beforeEach(() => {
    client = fakeClient();
    queue = new QueueService(async () => client as unknown as QueueClient, { lazy: true });
    job = new ProbeJob();
    logs = {
      log: jest.spyOn(Logger.prototype, 'log').mockImplementation(() => {}),
      error: jest.spyOn(Logger.prototype, 'error').mockImplementation(() => {}),
    };
  });
  afterEach(() => jest.restoreAllMocks());

  describe('enqueue', () => {
    it('creates the queue with the retry policy and sends under the idempotency key', async () => {
      await expect(queue.enqueue(job, { sourceKey: 'rbi_press' })).resolves.toBe('job-1');
      expect(client.createQueue).toHaveBeenCalledWith('probe.fetch', {
        policy: 'exclusive',
        ...retryOptions,
      });
      // An existing queue keeps its old settings unless it is updated.
      expect(client.updateQueue).toHaveBeenCalledWith('probe.fetch', retryOptions);
      expect(client.send).toHaveBeenCalledWith(
        'probe.fetch',
        { sourceKey: 'rbi_press' },
        { singletonKey: 'rbi_press' },
      );
    });

    it('returns null when the same work is already waiting or running', async () => {
      client.send.mockResolvedValue(null);
      await expect(queue.enqueue(job, { sourceKey: 'rbi_press' })).resolves.toBeNull();
    });

    it('sets the queue up once', async () => {
      await queue.enqueue(job, { sourceKey: 'a' });
      await queue.enqueue(job, { sourceKey: 'b' });
      expect(client.createQueue).toHaveBeenCalledTimes(1);
    });

    it('tries the set-up again after it failed', async () => {
      client.createQueue.mockRejectedValueOnce(new Error('gone'));
      await expect(queue.enqueue(job, { sourceKey: 'a' })).rejects.toThrow('gone');
      await expect(queue.enqueue(job, { sourceKey: 'a' })).resolves.toBe('job-1');
    });

    it('refuses an empty idempotency key, which would merge unrelated jobs', async () => {
      await expect(queue.enqueue(job, { sourceKey: '' })).rejects.toThrow('idempotency key');
      expect(client.send).not.toHaveBeenCalled();
    });
  });

  it('refuses to run jobs on the queue of the HTTP process (ADR-0006)', async () => {
    await expect(queue.consume(job)).rejects.toThrow('HTTP process');
    expect(client.work).not.toHaveBeenCalled();
  });

  describe('consume', () => {
    beforeEach(async () => {
      // The worker's queue is the eager one.
      queue = new QueueService(async () => client as unknown as QueueClient);
      await queue.consume(job);
    });

    it('sets up the queue and asks for the retry counts', () => {
      expect(client.createQueue).toHaveBeenCalled();
      expect(client.work).toHaveBeenCalledWith(
        'probe.fetch',
        { includeMetadata: true },
        expect.any(Function),
      );
    });

    it('handles a job inside its own logging context', async () => {
      await client.deliver(delivered());
      expect(job.handled).toEqual([
        {
          data: { sourceKey: 'rbi_press' },
          context: { requestId: 'job-1', traceId: expect.any(String), jobName: 'probe.fetch' },
        },
      ]);
      expect(logs.log).toHaveBeenCalledWith(
        expect.objectContaining({ message: 'job started', jobId: 'job-1', attempt: 1 }),
      );
      expect(logs.log).toHaveBeenCalledWith(
        expect.objectContaining({ message: 'job completed', durationMs: expect.any(Number) }),
      );
    });

    it('never logs the job data, which may hold personal data', async () => {
      job.failure = new Error('boom');
      await expect(client.deliver(delivered())).rejects.toThrow();
      const written = JSON.stringify([logs.log.mock.calls, logs.error.mock.calls]);
      expect(written).not.toContain('rbi_press');
    });

    it('reports a job that fails with something other than an Error', async () => {
      jest.spyOn(job, 'handle').mockRejectedValue(undefined);
      await expect(client.deliver(delivered())).rejects.toBeUndefined();
      expect(logs.error).toHaveBeenCalledWith(
        expect.objectContaining({ message: 'job failed', error: 'undefined' }),
        expect.any(String),
      );
    });

    it.each([
      [0, 1, true],
      [3, 4, false],
    ])(
      'rethrows a failure so pg-boss applies the policy (retry %i)',
      async (retryCount, attempt, willRetry) => {
        job.failure = new Error('boom');
        await expect(client.deliver(delivered(retryCount))).rejects.toBe(job.failure);
        expect(logs.error).toHaveBeenCalledWith(
          expect.objectContaining({ message: 'job failed', error: 'boom', attempt, willRetry }),
          expect.any(String),
        );
      },
    );
  });
});
