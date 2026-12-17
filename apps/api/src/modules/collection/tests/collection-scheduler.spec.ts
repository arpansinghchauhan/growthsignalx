import { Logger } from '@nestjs/common';
import type { QueueService } from '../../../core/queue/queue.service';
import { FetchJobProducer } from '../jobs/fetch.job';
import type { SourceRepository } from '../repositories/source.repository';
import { CollectionSchedulerService } from '../services/collection-scheduler.service';
import { sourceRow } from './collection-fakes';

/** An IST wall-clock time as an instant. */
const ist = (iso: string) => new Date(new Date(`${iso}Z`).getTime() - 5.5 * 3_600_000);

function setup(rows = [sourceRow({ schedule: '0 9,15,21 * * *' })]) {
  const sent: { name: string; data: object; key: string }[] = [];
  const producer = new FetchJobProducer();
  const queue = {
    enqueue: jest.fn(
      async (job: FetchJobProducer, data: { sourceKey: string; slot: string; trigger: string }) => {
        const key = job.idempotencyKey(data as never);
        // pg-boss refuses a second job with the same key while one is waiting.
        if (sent.some((s) => s.key === key)) return null;
        sent.push({ name: job.name, data, key });
        return `job-${sent.length}`;
      },
    ),
  };
  const repository = { findSchedulable: jest.fn(async () => rows) };
  const scheduler = new CollectionSchedulerService(
    repository as unknown as SourceRepository,
    queue as unknown as QueueService,
    producer,
  );
  return { scheduler, sent, queue, repository };
}

describe('CollectionSchedulerService', () => {
  beforeAll(() => Logger.overrideLogger(false));

  it('enqueues a source in the minute its cron fires, with the hour slot in IST', async () => {
    const { scheduler, sent } = setup();
    expect(await scheduler.tick(ist('2026-12-17T08:59:30'))).toBe(0);
    expect(await scheduler.tick(ist('2026-12-17T09:00:10'))).toBe(1);
    expect(sent).toEqual([
      expect.objectContaining({
        name: 'collection.fetch',
        data: { sourceKey: 'district_office_notices', slot: '2026-12-17T09', trigger: 'scheduled' },
        key: 'district_office_notices:2026-12-17T09',
      }),
    ]);
  });

  it('does not enqueue twice for the same minute or the same hour', async () => {
    const { scheduler, sent } = setup();
    await scheduler.tick(ist('2026-12-17T09:00:10'));
    await scheduler.tick(ist('2026-12-17T09:00:40')); // same minute: nothing new is due
    expect(sent).toHaveLength(1);
    const { scheduler: restarted, sent: sentAgain, queue } = setup();
    await restarted.tick(ist('2026-12-17T09:00:10'));
    expect(queue.enqueue).toHaveBeenCalledTimes(1);
    expect(sentAgain).toHaveLength(1);
  });

  it('answers 0 when the queue already holds that hour (idempotent)', async () => {
    const { scheduler, queue } = setup();
    queue.enqueue.mockResolvedValueOnce(null);
    expect(await scheduler.tick(ist('2026-12-17T09:00:10'))).toBe(0);
  });

  it('makes up minutes missed during a short pause', async () => {
    const { scheduler, sent } = setup();
    await scheduler.tick(ist('2026-12-17T08:58:00'));
    await scheduler.tick(ist('2026-12-17T09:02:00')); // 09:00 fell in the gap
    expect(sent).toHaveLength(1);
  });

  it('does not make up a pause longer than ten minutes', async () => {
    const { scheduler, sent } = setup();
    await scheduler.tick(ist('2026-12-17T08:30:00'));
    await scheduler.tick(ist('2026-12-17T09:30:00'));
    expect(sent).toHaveLength(0);
  });

  it('skips a source with an unreadable schedule and still serves the others', async () => {
    const { scheduler, sent } = setup([
      sourceRow({ id: 'a', key: 'broken', schedule: 'not a cron' }),
      sourceRow({ id: 'b', key: 'fine', schedule: '0 9 * * *' }),
    ]);
    expect(await scheduler.tick(ist('2026-12-17T09:00:00'))).toBe(1);
    expect(sent[0]!.data).toMatchObject({ sourceKey: 'fine' });
  });

  it('keeps going when enqueueing one source fails', async () => {
    const { scheduler, queue } = setup([
      sourceRow({ id: 'a', key: 'one', schedule: '0 9 * * *' }),
      sourceRow({ id: 'b', key: 'two', schedule: '0 9 * * *' }),
    ]);
    queue.enqueue.mockRejectedValueOnce(new Error('queue down'));
    expect(await scheduler.tick(ist('2026-12-17T09:00:00'))).toBe(1);
  });

  it('survives a database error and works again on the next tick', async () => {
    const { scheduler, repository } = setup();
    repository.findSchedulable.mockRejectedValueOnce(new Error('db down'));
    expect(await scheduler.tick(ist('2026-12-17T09:00:00'))).toBe(0);
    expect(await scheduler.tick(ist('2026-12-17T15:00:00'))).toBe(1);
  });

  it('the producer cannot run a job', async () => {
    await expect(new FetchJobProducer().handle()).rejects.toThrow('worker only');
  });
});
