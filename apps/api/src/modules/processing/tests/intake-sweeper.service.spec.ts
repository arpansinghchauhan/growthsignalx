import type { QueueService } from '../../../core/queue/queue.service';
import type { RenderJob } from '../jobs/render.job';
import type { IntakeItemRepository } from '../repositories/intake-item.repository';
import { IntakeSweeperService, STALE_AFTER_MS } from '../services/intake-sweeper.service';

function harness(stale: { id: string }[], fail = false) {
  const intake = {
    findStaleNew: jest.fn(async () => {
      if (fail) throw new Error('db down');
      return stale;
    }),
  };
  const queue = { enqueue: jest.fn(async () => 'job') };
  const render = {} as RenderJob;
  const service = new IntakeSweeperService(
    intake as unknown as IntakeItemRepository,
    queue as unknown as QueueService,
    render,
  );
  return { service, intake, queue, render };
}

describe('IntakeSweeperService', () => {
  const now = new Date('2026-12-17T10:00:00Z');

  it('queues the render job again for every item left in new', async () => {
    const h = harness([{ id: 'a' }, { id: 'b' }]);
    expect(await h.service.sweep(now)).toBe(2);
    expect(h.queue.enqueue).toHaveBeenCalledWith(h.render, { intakeItemId: 'a' });
    expect(h.queue.enqueue).toHaveBeenCalledWith(h.render, { intakeItemId: 'b' });
  });

  it('only looks at items older than the grace period', async () => {
    const h = harness([]);
    await h.service.sweep(now);
    expect(h.intake.findStaleNew).toHaveBeenCalledWith(
      new Date(now.getTime() - STALE_AFTER_MS),
      expect.any(Number),
    );
    expect(h.queue.enqueue).not.toHaveBeenCalled();
  });

  it('does not throw when the database fails; the next pass tries again', async () => {
    const h = harness([], true);
    await expect(h.service.sweep(now)).resolves.toBe(0);
  });
});
