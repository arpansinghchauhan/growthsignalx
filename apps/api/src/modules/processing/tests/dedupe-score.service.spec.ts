import { join } from 'node:path';
import type { AppConfig } from '../../../core/config/app-config';
import { AvailabilityJob } from '../jobs/availability.job';
import { DedupeJob } from '../jobs/dedupe.job';
import { PiiJob } from '../jobs/pii.job';
import type { IntakeItemRepository } from '../repositories/intake-item.repository';
import { ScoreJob } from '../jobs/score.job';
import {
  PipelineStaleError,
  type PipelineRecord,
  type RecordPipelineRepository,
} from '../repositories/record-pipeline.repository';
import { DedupeService } from '../services/dedupe.service';
import { ScoreService, isDatedType } from '../services/score.service';

function record(overrides: Partial<PipelineRecord> = {}): PipelineRecord {
  return {
    id: 'rec-new',
    contentType: 'benefit',
    scope: 'city',
    issuingBody: 'नगर निगम कानपुर',
    titleHi: 'कन्या सुमंगला योजना में आवेदन शुरू',
    summaryHi: null,
    visualPotential: false,
    lifecycle: 'draft',
    lockedUntil: null,
    publishedAt: null,
    availability: 'unknown',
    version: 3,
    piiCheckedAt: new Date('2026-12-20T00:00:00Z'),
    piiCheckedVersion: 3, // a complete personal-data check at the current version
    hasPersonalDataRisk: false,
    evidence: [],
    sources: [{ source: { cityId: 'kanpur' } }],
    ...overrides,
  };
}

function dedupeHarness(current: PipelineRecord | null, candidates: PipelineRecord[]) {
  const repo = {
    find: jest.fn(async () => current),
    findCandidates: jest.fn(async () => candidates),
    mergeDuplicate: jest.fn(async () => ({
      targetVersion: 4,
      evidenceApplied: false,
      pendingCorrection: false,
    })),
  };
  const events = { emit: jest.fn() };
  const service = new DedupeService(repo as unknown as RecordPipelineRepository, events as never);
  return { repo, events, service };
}

describe('DedupeService', () => {
  it('leaves a record under review alone on either side of a merge (GSX-30)', async () => {
    const locked = { lifecycle: 'in_review' as const, lockedUntil: new Date(Date.now() + 60_000) };
    for (const [current, candidate] of [
      [record(locked), record({ id: 'rec-old' })],
      [record(), record({ id: 'rec-old', ...locked })],
    ]) {
      const h = dedupeHarness(current!, [candidate!]);
      expect(await h.service.run('rec-new')).toMatchObject({ merged: false });
      expect(h.repo.mergeDuplicate).not.toHaveBeenCalled();
    }
  });

  it('merges a record that was only looked at, once the lock has lapsed', async () => {
    const lapsed = { lifecycle: 'in_review' as const, lockedUntil: new Date(Date.now() - 1000) };
    const h = dedupeHarness(record(lapsed), [record({ id: 'rec-old' })]);
    expect(await h.service.run('rec-new')).toMatchObject({ merged: true });
  });

  it('folds the same scheme from a second source into the first record', async () => {
    const old = record({ id: 'rec-old', titleHi: 'कन्या सुमंगला योजना में आवेदन शुरू!' });
    const h = dedupeHarness(record(), [old]);
    expect(await h.service.run('rec-new')).toEqual({
      recordId: 'rec-old',
      merged: true,
      version: 4,
    });
    expect(h.repo.mergeDuplicate).toHaveBeenCalledWith(
      expect.objectContaining({ id: 'rec-old', version: 3, lifecycle: 'draft', publishedAt: null }),
      { id: 'rec-new', version: 3 },
      false,
    );
    expect(h.events.emit).toHaveBeenCalledWith(
      'processing.record.deduped',
      expect.objectContaining({
        recordId: 'rec-old',
        duplicateRecordId: 'rec-new',
        correction: false,
      }),
    );
  });

  it('does not fold a notice of another city or scope on the title path', async () => {
    const lucknow = record({ id: 'rec-lko', sources: [{ source: { cityId: 'lucknow' } }] });
    const state = record({ id: 'rec-up', scope: 'up_state', sources: [] });
    const h = dedupeHarness(record(), [lucknow, state]);
    expect(await h.service.run('rec-new')).toEqual({
      recordId: 'rec-new',
      merged: false,
      version: 3,
    });
    expect(h.repo.mergeDuplicate).not.toHaveBeenCalled();
  });

  it('folds state-wide notices of one body without a city', async () => {
    const a = record({ id: 'rec-a', scope: 'up_state', sources: [] });
    const h = dedupeHarness(record({ scope: 'up_state', sources: [] }), [a]);
    expect(await h.service.run('rec-new')).toMatchObject({ recordId: 'rec-a', merged: true });
  });

  it('asks for the newest candidates first', async () => {
    const src = (await import('node:fs')).readFileSync(
      join(__dirname, '../repositories/record-pipeline.repository.ts'),
      'utf8',
    );
    expect(src).toContain("orderBy: { createdAt: 'desc' }");
  });

  it('updates the existing evidence for a corrigendum', async () => {
    const old = record({ id: 'rec-old', titleHi: 'कन्या सुमंगला योजना में आवेदन शुरू' });
    const h = dedupeHarness(
      record({ titleHi: 'कन्या सुमंगला योजना में आवेदन शुरू शुद्धिपत्र', lastDate: undefined } as never),
      [old],
    );
    expect(await h.service.run('rec-new')).toMatchObject({ recordId: 'rec-old', merged: true });
    expect(h.repo.mergeDuplicate).toHaveBeenCalledWith(
      expect.objectContaining({ id: 'rec-old' }),
      { id: 'rec-new', version: 3 },
      true,
    );
  });

  it('matches by official link and passes the correction flag', async () => {
    const link = { fieldName: 'officialLink', value: 'https://up.gov.in/a' };
    const old = record({ id: 'rec-old', issuingBody: null, titleHi: 'पुराना', evidence: [link] });
    const h = dedupeHarness(record({ issuingBody: null, titleHi: 'शुद्धिपत्र', evidence: [link] }), [
      old,
    ]);
    expect(await h.service.run('rec-new')).toMatchObject({ recordId: 'rec-old' });
    expect(h.repo.findCandidates).toHaveBeenCalledWith('rec-new', null, 'https://up.gov.in/a');
    expect(h.repo.mergeDuplicate).toHaveBeenCalledWith(
      expect.objectContaining({ id: 'rec-old' }),
      { id: 'rec-new', version: 3 },
      true,
    );
  });

  it('keeps the new record when nothing matches, or the type differs', async () => {
    const other = record({ id: 'rec-old', contentType: 'alert' });
    const h = dedupeHarness(record(), [other, record({ id: 'rec-x', issuingBody: 'अन्य' })]);
    expect(await h.service.run('rec-new')).toMatchObject({ recordId: 'rec-new', merged: false });
    expect(h.repo.mergeDuplicate).not.toHaveBeenCalled();
    expect(h.events.emit).not.toHaveBeenCalled();
  });

  it('a correction for a PUBLISHED record is reported as pending, not applied, and the event says so', async () => {
    const published = record({
      id: 'rec-old',
      lifecycle: 'published',
      publishedAt: new Date('2026-12-01T00:00:00Z'),
      titleHi: 'कन्या सुमंगला योजना में आवेदन शुरू',
    });
    const h = dedupeHarness(record({ titleHi: 'कन्या सुमंगला योजना में आवेदन शुरू शुद्धिपत्र' }), [published]);
    h.repo.mergeDuplicate.mockResolvedValueOnce({
      targetVersion: 4,
      evidenceApplied: false,
      pendingCorrection: true,
    });
    await h.service.run('rec-new');
    expect(h.repo.mergeDuplicate).toHaveBeenCalledWith(
      expect.objectContaining({
        id: 'rec-old',
        lifecycle: 'published',
        publishedAt: new Date('2026-12-01T00:00:00Z'),
      }),
      expect.anything(),
      true,
    );
    expect(h.events.emit).toHaveBeenCalledWith(
      'processing.record.deduped',
      expect.objectContaining({
        pendingCorrection: true,
        supersededRecordId: 'rec-new',
        correction: true,
      }),
    );
  });

  it('a stale merge (the repository refuses it) propagates, emits nothing and folds nothing', async () => {
    const h = dedupeHarness(record(), [record({ id: 'rec-old' })]);
    h.repo.mergeDuplicate.mockRejectedValueOnce(new PipelineStaleError('the target moved'));
    await expect(h.service.run('rec-new')).rejects.toBeInstanceOf(PipelineStaleError);
    expect(h.events.emit).not.toHaveBeenCalled();
  });

  it.each([
    ['never checked', { piiCheckedAt: null, piiCheckedVersion: null }],
    ['checked at an older version (the record changed since)', { piiCheckedVersion: 2 }],
    ['certificate without a time (a failed or pending check)', { piiCheckedAt: null }],
  ])('does not advance a record whose personal-data check is %s', async (_name, overrides) => {
    const h = dedupeHarness(record(overrides), [record({ id: 'rec-old' })]);
    expect(await h.service.run('rec-new')).toBeNull();
    expect(h.repo.findCandidates).not.toHaveBeenCalled();
    expect(h.repo.mergeDuplicate).not.toHaveBeenCalled();
    expect(h.events.emit).not.toHaveBeenCalled();
  });

  it('returns null when the record is gone (an earlier run folded it)', async () => {
    const h = dedupeHarness(null, []);
    expect(await h.service.run('rec-new')).toBeNull();
    expect(h.repo.findCandidates).not.toHaveBeenCalled();
  });
});

describe('DedupeJob', () => {
  const build = (items: { id: string; documentId: string | null }[] = []) => {
    const queue = { enqueue: jest.fn(async () => 'j') };
    const dedupe = {
      run: jest.fn(
        async () =>
          ({ recordId: 'rec-new', merged: false, version: 3 }) as {
            recordId: string;
            merged: boolean;
            version: number;
          } | null,
      ),
    };
    const intake = { findByRecordId: jest.fn(async () => items) };
    const scoreJob = { name: 'processing.score' } as ScoreJob;
    const piiJob = { name: 'processing.pii' } as PiiJob;
    const job = new DedupeJob(
      dedupe as unknown as DedupeService,
      queue as never,
      scoreJob,
      piiJob,
      intake as unknown as IntakeItemRepository,
    );
    return { queue, dedupe, intake, scoreJob, piiJob, job };
  };

  it('queues scoring for a record that stays itself, and nothing when there is none', async () => {
    const h = build();
    expect(h.job.idempotencyKey({ recordId: 'r1' })).toBe('r1:dedupe');
    await h.job.handle({ recordId: 'rec-new' });
    expect(h.queue.enqueue).toHaveBeenCalledWith(h.scoreJob, { recordId: 'rec-new' });
    h.dedupe.run.mockResolvedValueOnce(null);
    h.queue.enqueue.mockClear();
    await h.job.handle({ recordId: 'rec-new' });
    expect(h.queue.enqueue).not.toHaveBeenCalled();
  });

  it('after a merge, re-checks the surviving record instead of scoring it', async () => {
    const h = build([
      { id: 'item-none', documentId: null },
      { id: 'item-old', documentId: 'doc-old' },
      { id: 'item-moved-in', documentId: 'doc-new' },
    ]);
    h.dedupe.run.mockResolvedValueOnce({ recordId: 'rec-old', merged: true, version: 4 });
    await h.job.handle({ recordId: 'rec-new' });
    expect(h.intake.findByRecordId).toHaveBeenCalledWith('rec-old');
    expect(h.queue.enqueue).toHaveBeenCalledTimes(1);
    expect(h.queue.enqueue).toHaveBeenCalledWith(h.piiJob, {
      intakeItemId: 'item-old',
      recordId: 'rec-old',
      recordVersion: 4,
    });
    expect(h.queue.enqueue).not.toHaveBeenCalledWith(h.scoreJob, expect.anything());
  });

  it('a merged record with no readable source document fails loudly and never advances', async () => {
    const h = build([{ id: 'item-none', documentId: null }]);
    h.dedupe.run.mockResolvedValueOnce({ recordId: 'rec-old', merged: true, version: 4 });
    await expect(h.job.handle({ recordId: 'rec-new' })).rejects.toThrow('no source document');
    expect(h.queue.enqueue).not.toHaveBeenCalled();
  });
});

const config = { configDir: join(__dirname, '../../../../../../config') } as AppConfig;

function scoreHarness(current: PipelineRecord | null) {
  const repo = {
    find: jest.fn(async () => current),
    saveScore: jest.fn(async () => true),
    saveAvailability: jest.fn(async () => undefined),
    findDatedIds: jest.fn(async () => ['a', 'b']),
  };
  const events = { emit: jest.fn() };
  const service = new ScoreService(
    repo as unknown as RecordPipelineRepository,
    config,
    events as never,
  );
  service.now = () => new Date('2026-12-17T10:00:00Z');
  return { repo, events, service };
}

describe('ScoreService', () => {
  it('writes score, lane and availability from the evidence', async () => {
    const h = scoreHarness(
      record({
        evidence: [
          { fieldName: 'benefitAmount', value: 5000 },
          { fieldName: 'lastDate', value: '2026-12-19' },
        ],
        visualPotential: true,
      }),
    );
    await h.service.run('rec-new');
    expect(h.repo.saveScore).toHaveBeenCalledWith(
      'rec-new',
      { attentionScore: 91, urgencyLane: 'deep', availability: 'closing_soon' },
      3, // the version it was scored at: the write is refused if the record moved
    );
    expect(h.events.emit).toHaveBeenCalledWith(
      'processing.record.scored',
      expect.objectContaining({ recordId: 'rec-new', attentionScore: 91 }),
    );
  });

  it('uses the IST date: 20:00 UTC on the 16th is already the 17th in India', async () => {
    const h = scoreHarness(record({ evidence: [{ fieldName: 'lastDate', value: '2026-12-16' }] }));
    h.service.now = () => new Date('2026-12-16T20:00:00Z');
    await h.service.run('rec-new');
    expect(h.repo.saveScore).toHaveBeenCalledWith(
      'rec-new',
      expect.objectContaining({ availability: 'closed' }),
      3,
    );
  });

  it('ignores a malformed date value and calls a type without dates evergreen', async () => {
    const h = scoreHarness(
      record({ contentType: 'civic_notice', evidence: [{ fieldName: 'lastDate', value: 'soon' }] }),
    );
    await h.service.run('rec-new');
    expect(h.repo.saveScore).toHaveBeenCalledWith(
      'rec-new',
      expect.objectContaining({ availability: 'evergreen', urgencyLane: 'deep' }),
      3,
    );
  });

  it('skips a record that is gone', async () => {
    const h = scoreHarness(null);
    await h.service.run('x');
    expect(h.repo.saveScore).not.toHaveBeenCalled();
  });

  it.each([
    ['never checked', { piiCheckedAt: null, piiCheckedVersion: null }],
    ['checked at an older version', { piiCheckedVersion: 2 }],
  ])(
    'does not score or emit for a record whose personal-data check is %s',
    async (_name, overrides) => {
      const h = scoreHarness(record(overrides));
      await h.service.run('rec-new');
      expect(h.repo.saveScore).not.toHaveBeenCalled();
      expect(h.events.emit).not.toHaveBeenCalled();
    },
  );

  it('emits no score event when the write is refused because the record moved after it was read', async () => {
    const h = scoreHarness(record());
    h.repo.saveScore.mockResolvedValueOnce(false);
    await h.service.run('rec-new');
    expect(h.repo.saveScore).toHaveBeenCalledTimes(1);
    expect(h.events.emit).not.toHaveBeenCalled();
  });

  it('the nightly pass refreshes availability only: it never scores, emits, or needs a certificate', async () => {
    const h = scoreHarness(record({ piiCheckedAt: null, piiCheckedVersion: null }));
    expect(await h.service.refreshAll()).toBe(2);
    expect(h.repo.saveAvailability).toHaveBeenCalledTimes(2);
    expect(h.repo.saveScore).not.toHaveBeenCalled();
    expect(h.events.emit).not.toHaveBeenCalled();
  });

  it('isDatedType: dated types carry a date field, the others are evergreen', () => {
    expect(isDatedType('benefit')).toBe(true);
    expect(isDatedType('price_change')).toBe(true);
    expect(isDatedType('civic_notice')).toBe(false);
    expect(isDatedType('alert')).toBe(false);
    expect(isDatedType('mystery')).toBe(false);
  });
});

describe('AvailabilityJob', () => {
  it('is one pass per IST day and refreshes every dated record', async () => {
    const score = { refreshAll: jest.fn(async () => 3) };
    const job = new AvailabilityJob(score as unknown as ScoreService);
    expect(job.idempotencyKey({ day: '2026-12-17' })).toBe('2026-12-17');
    await job.handle({ day: '2026-12-17' });
    expect(score.refreshAll).toHaveBeenCalledTimes(1);
  });
});
