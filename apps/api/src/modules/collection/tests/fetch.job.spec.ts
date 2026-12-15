import { fetchSlot, FetchJob } from '../jobs/fetch.job';
import type { FetchService } from '../services/fetch.service';

describe('FetchJob', () => {
  const run = jest.fn(async () => ({ kind: 'skipped' as const, reason: 'x' }));
  const job = new FetchJob({ run } as unknown as FetchService);

  it('names the hour in IST: 18:29 UTC on 16 Dec is 23:59 IST, 18:30 UTC is 00:00 the next day', () => {
    expect(fetchSlot(new Date('2026-12-16T18:29:00Z'))).toBe('2026-12-16T23');
    expect(fetchSlot(new Date('2026-12-16T18:30:00Z'))).toBe('2026-12-17T00');
  });

  it('gives one key per source and hour, so a second request in the hour is not queued twice', () => {
    const a = job.idempotencyKey({
      sourceKey: 'rbi_press',
      slot: '2026-12-17T12',
      trigger: 'scheduled',
    });
    expect(a).toBe('rbi_press:2026-12-17T12');
    expect(
      job.idempotencyKey({ sourceKey: 'pib_rss', slot: '2026-12-17T12', trigger: 'scheduled' }),
    ).not.toBe(a);
    expect(
      job.idempotencyKey({ sourceKey: 'rbi_press', slot: '2026-12-17T13', trigger: 'scheduled' }),
    ).not.toBe(a);
  });

  it('keeps a manual run apart from the scheduled run of the same hour', () => {
    const manual = job.idempotencyKey({
      sourceKey: 'rbi_press',
      slot: '2026-12-17T12',
      trigger: 'manual',
    });
    expect(manual).toBe('rbi_press:2026-12-17T12:manual');
  });

  it('hands the source and trigger to the service', async () => {
    await job.handle({ sourceKey: 'rbi_press', slot: '2026-12-17T12', trigger: 'manual' });
    expect(run).toHaveBeenCalledWith({ sourceKey: 'rbi_press', trigger: 'manual' });
  });

  it('retries a job that failed on our own side, twice, with a growing delay', () => {
    expect(job.retry).toEqual({ retryLimit: 2, retryDelaySeconds: 60, retryBackoff: true });
  });
});
