import { PiiJob } from '../jobs/pii.job';
import type { RecordPipelineRepository } from '../repositories/record-pipeline.repository';
import {
  PII_STALE_AFTER_MS,
  PiiRecheckSweeperService,
} from '../services/pii-recheck-sweeper.service';

const NOW = new Date('2026-12-21T10:00:00Z');

function build(rows: { recordId: string; version: number; intakeItemId: string }[]) {
  const records = { findUncertified: jest.fn(async () => rows) };
  const queue = { enqueue: jest.fn(async () => 'job') };
  const piiJob = { name: 'processing.pii' } as PiiJob;
  const sweeper = new PiiRecheckSweeperService(
    records as unknown as RecordPipelineRepository,
    queue as never,
    piiJob,
  );
  return { records, queue, piiJob, sweeper };
}

describe('PiiRecheckSweeperService', () => {
  it('queues a check for each stuck record at its CURRENT version, older than the grace period', async () => {
    const h = build([
      { recordId: 'r1', version: 5, intakeItemId: 'i1' },
      { recordId: 'r2', version: 2, intakeItemId: 'i2' },
    ]);
    expect(await h.sweeper.sweep(NOW)).toBe(2);
    expect(h.records.findUncertified).toHaveBeenCalledWith(
      new Date(NOW.getTime() - PII_STALE_AFTER_MS),
      100,
    );
    expect(h.queue.enqueue).toHaveBeenCalledWith(h.piiJob, {
      intakeItemId: 'i1',
      recordId: 'r1',
      recordVersion: 5,
    });
    expect(h.queue.enqueue).toHaveBeenCalledWith(h.piiJob, {
      intakeItemId: 'i2',
      recordId: 'r2',
      recordVersion: 2,
    });
  });

  it('survives an enqueue failure for one record and still queues the others (the next pass tries again)', async () => {
    const h = build([
      { recordId: 'r1', version: 5, intakeItemId: 'i1' },
      { recordId: 'r2', version: 2, intakeItemId: 'i2' },
    ]);
    h.queue.enqueue.mockRejectedValueOnce(new Error('queue down'));
    expect(await h.sweeper.sweep(NOW)).toBe(1);
  });

  it('never throws when the lookup fails', async () => {
    const h = build([]);
    h.records.findUncertified.mockRejectedValueOnce(new Error('db down'));
    await expect(h.sweeper.sweep(NOW)).resolves.toBe(0);
  });
});
