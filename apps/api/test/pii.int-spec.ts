import { execFileSync, execSync } from 'node:child_process';
import { apiDir, testEnv } from './test-env';

/**
 * Runs the real pii service and record repository on the real (isolated test) database, in a
 * child process: Jest cannot load Prisma's engine (docs/ARCHITECTURE.md gotchas). The model is the
 * scripted mock and storage is a stub, so nothing external is called. Synthetic data only.
 */
const SCRIPT = `
const { randomUUID } = require('node:crypto');
const { EventEmitter2 } = require('@nestjs/event-emitter');
const { PrismaService } = require('./dist/core/database/prisma.service');
const { DocumentRepository } = require('./dist/modules/collection/repositories/document.repository');
const { IntakeItemRepository } = require('./dist/modules/processing/repositories/intake-item.repository');
const { RecordRepository } = require('./dist/modules/processing/repositories/record.repository');
const { AiCallService } = require('./dist/modules/processing/ai/ai-call.service');
const { MockAiClient } = require('./dist/modules/processing/ai/mock-ai-client');
const { PiiStaleSnapshotError } = require('./dist/modules/processing/repositories/record.repository');
const { PiiService, PiiIncompleteError } = require('./dist/modules/processing/services/pii.service');
const { RecordPipelineRepository } = require('./dist/modules/processing/repositories/record-pipeline.repository');
const { DedupeService } = require('./dist/modules/processing/services/dedupe.service');

const NAME = 'Testnaam Kumar';
const PHONE = '9876543210';
const KEY = 'int_pii_probe';

(async () => {
  const prisma = new PrismaService({ databaseUrl: process.env.DATABASE_URL });
  const data = { name: 'Probe', category: 'test', tier: 'D', priority: 'later', method: 'html_list',
    url: 'https://example.invalid/', status: 'active', consecutiveFailures: 0, deletedAt: null };
  const source = await prisma.source.upsert({ where: { key: KEY }, create: { key: KEY, ...data }, update: data });
  const config = { processing: { renderMaxPages: 30, modelTriage: 'm-triage' } };
  let answer = JSON.stringify({ containsPersonalData: true, personalValues: [NAME, PHONE] });
  const events = new EventEmitter2();
  const emitted = [];
  events.on('processing.pii.checked', () => emitted.push('checked'));
  const service = new PiiService(
    new IntakeItemRepository(prisma), new DocumentRepository(prisma), new RecordRepository(prisma),
    { get: async () => Buffer.from('png') },
    new AiCallService(new MockAiClient(() => answer)), config, events,
  );

  async function seed(title) {
    const id = randomUUID();
    const sha = randomUUID().replace(/-/g, '');
    const doc = await prisma.document.create({ data: { sourceId: source.id, originUrl: 'https://example.invalid/' + sha,
      fetchedAt: new Date(), sha256: sha, mimeType: 'application/pdf', storageKey: 'k/' + sha, sizeBytes: 3,
      pageCount: 1, pageImageKeys: ['p/1.png'] } });
    await prisma.record.create({ data: { id, slug: 'old-' + PHONE + '-' + id.slice(0, 8), contentType: 'civic_notice',
      pillar: 'civic', scope: 'city', titleHi: title, summaryHi: 'संपर्क ' + NAME + ' ' + PHONE,
      tags: [], suggestedAudiences: [], suggestedAreas: [] } });
    await prisma.recordFieldEvidence.createMany({ data: [
      { recordId: id, fieldName: 'contact', value: Number(PHONE), documentId: doc.id, pageNumber: 1, extractedBy: 'model', quote: 'संपर्क ' + NAME },
      { recordId: id, fieldName: 'lastDate', value: '2026-12-31', documentId: doc.id, pageNumber: 1, extractedBy: 'model', quote: 'अंतिम तिथि 31/12/2026' },
    ] });
    const item = await prisma.intakeItem.create({ data: { route: 'manual_link', documentId: doc.id, recordId: id,
      status: 'linked', rawText: 'सूची ' + NAME } });
    return { id, doc, item };
  }
  const state = async (s) => {
    const rec = await prisma.record.findUnique({ where: { id: s.id }, include: { evidence: true } });
    const doc = await prisma.document.findUnique({ where: { id: s.doc.id } });
    const item = await prisma.intakeItem.findUnique({ where: { id: s.item.id } });
    return { rec, doc, item };
  };
  const leaks = (st) => JSON.stringify([st.rec.summaryHi, st.rec.slug, st.rec.evidence.map((e) => [e.quote, e.value]), st.item.rawText])
    .includes(NAME) || JSON.stringify([st.rec.slug, st.rec.evidence.map((e) => e.value)]).includes(PHONE);
  // Unlisted names cannot be found without the model, so an incomplete run is held back (unchecked,
  // flagged) rather than clean; the numbers the patterns can see are still stripped.
  const phoneLeaks = (st) => JSON.stringify([st.rec.summaryHi, st.rec.slug, st.rec.evidence.map((e) => [e.quote, e.value]), st.item.rawText]).includes(PHONE);
  const out = {};

  // success: completed, stripped values persisted, the slug rewritten for an unpublished draft
  const a = await seed('Testnaam ' + PHONE + ' सूची');
  await service.run(a.item.id);
  let st = await state(a);
  out.success = { checked: st.rec.piiCheckedVersion === st.rec.version && st.rec.piiCheckedAt !== null,
    risk: st.rec.hasPersonalDataRisk, docFlag: st.doc.containsPersonalData, itemError: st.item.error,
    leaks: leaks(st), evidence: st.rec.evidence.map((e) => e.fieldName), slugOpaque: /^record-[0-9a-f]{8}$/.test(st.rec.slug),
    emitted: emitted.length };

  // incomplete: stripped and flagged but never marked checked; no event; retry completes
  const b = await seed('सूची');
  answer = 'not json';
  let threw = null;
  try { await service.run(b.item.id); } catch (e) { threw = e instanceof PiiIncompleteError ? e.reason : String(e); }
  st = await state(b);
  out.incomplete = { threw, checked: st.rec.piiCheckedAt, risk: st.rec.hasPersonalDataRisk, docFlag: st.doc.containsPersonalData,
    itemError: st.item.error, leaks: phoneLeaks(st), emitted: emitted.length };
  answer = JSON.stringify({ containsPersonalData: true, personalValues: [NAME, PHONE] });
  await service.run(b.item.id);
  st = await state(b);
  out.retry = { checked: st.rec.piiCheckedVersion === st.rec.version, itemError: st.item.error, risk: st.rec.hasPersonalDataRisk, emitted: emitted.length };

  // a later clean answer never lowers the risk flag or clears the document flag
  answer = JSON.stringify({ containsPersonalData: false, personalValues: [] });
  await service.run(b.item.id);
  st = await state(b);
  out.monotonic = { risk: st.rec.hasPersonalDataRisk, docFlag: st.doc.containsPersonalData };

  // atomic: the CAS write and the evidence edits succeed first, then the LAST write fails (an intake item that does
  // not exist). Everything before it must roll back. The genuine expected snapshot is supplied, so the early
  // writes really are attempted and the failure is the intended late one, not a missing argument.
  const c = await seed('सूची');
  const before = await state(c);
  const missingIntake = randomUUID();
  let thrown = null;
  try {
    await new RecordRepository(prisma).applyPii(c.id,
      { titleHi: 'changed', summaryHi: null, whatToDoHi: null, issuingBody: null, tags: [], suggestedAudiences: [],
        suggestedAreas: [], hasPersonalDataRisk: true, evidenceQuotes: [], evidenceDeleteIds: before.rec.evidence.map((e) => e.id) },
      { expected: { version: before.rec.version, lifecycle: before.rec.lifecycle, publishedAt: before.rec.publishedAt },
        documentIds: [c.doc.id], flagDocuments: true,
        intakeUpdates: [{ intakeItemId: missingIntake,
          data: { rawText: null, promptVersion: 'x', model: 'x', tokensIn: 0, tokensOut: 0, error: null } }],
        complete: true });
  } catch (e) { thrown = e; }
  const after = await state(c);
  out.atomic = { failedForMissingIntake: thrown !== null && !(thrown instanceof PiiStaleSnapshotError) && /not found|P2025|No record/i.test(String(thrown.code ?? '') + ' ' + String(thrown.message ?? '')),
    notStale: !(thrown instanceof PiiStaleSnapshotError),
    titleKept: after.rec.titleHi === before.rec.titleHi, evidenceKept: after.rec.evidence.length === 2,
    versionKept: after.rec.version === before.rec.version, risk: after.rec.hasPersonalDataRisk, docFlag: after.doc.containsPersonalData,
    unchecked: after.rec.piiCheckedAt === null };

  // concurrency: two checks that read the same version race; exactly one wins and the version moves exactly once
  const e = await seed('सूची');
  const base = await state(e);
  const apply = (marker) => new RecordRepository(prisma).applyPii(e.id,
    { titleHi: marker, summaryHi: null, whatToDoHi: null, issuingBody: null, tags: [], suggestedAudiences: [],
      suggestedAreas: [], hasPersonalDataRisk: false, evidenceQuotes: [], evidenceDeleteIds: [] },
    { expected: { version: base.rec.version, lifecycle: base.rec.lifecycle, publishedAt: base.rec.publishedAt },
      documentIds: [e.doc.id], flagDocuments: false,
      intakeUpdates: [{ intakeItemId: e.item.id, data: { rawText: null, promptVersion: 'x', model: 'x', tokensIn: 0, tokensOut: 0, error: null } }],
      complete: true });
  const settled = await Promise.allSettled([apply('first'), apply('second')]);
  const won = await state(e);
  out.concurrent = { fulfilled: settled.filter((r) => r.status === 'fulfilled').length,
    stale: settled.filter((r) => r.status === 'rejected' && r.reason instanceof PiiStaleSnapshotError).length,
    versionMovedOnce: won.rec.version === base.rec.version + 1,
    certifiedAtCurrent: won.rec.piiCheckedVersion === won.rec.version && won.rec.piiCheckedAt !== null,
    titleFromWinner: ['first', 'second'].includes(won.rec.titleHi) };
  // a certificate goes stale when anything else moves the version afterwards
  await prisma.record.update({ where: { id: e.id }, data: { version: { increment: 1 } } });
  const moved = await state(e);
  out.concurrent.staleAfterChange = moved.rec.piiCheckedVersion !== moved.rec.version;

  // combined path: PII certificate -> dedupe; a merge invalidates the survivor, re-checks ALL its documents, carries risk
  answer = JSON.stringify({ containsPersonalData: false, personalValues: [] });
  const dedupeEvents = new EventEmitter2();
  const dedupe = new DedupeService(new RecordPipelineRepository(prisma), dedupeEvents);
  const link = 'https://example.invalid/scheme/' + randomUUID();
  const target = await seed('सूची');
  const dup = await seed('सूची');
  for (const s of [target, dup]) {
    await prisma.record.update({ where: { id: s.id }, data: { issuingBody: 'Probe Body ' + link, titleHi: 'योजना आवेदन सूची नोटिस', contentType: 'benefit' } });
  }
  // pending: neither record has a certificate yet, so dedupe must not advance or merge anything
  const pendingResult = await dedupe.run(dup.id);
  const dupPending = await prisma.record.findUnique({ where: { id: dup.id } });
  out.combined = { pendingAdvanced: pendingResult !== null, pendingMerged: dupPending.deletedAt !== null };
  // incomplete check: stripped and flagged, but never certified, so dedupe still does not advance it
  answer = 'not json';
  try { await service.run(dup.item.id); } catch (err) { /* incomplete, expected */ }
  out.combined.incompleteAdvanced = (await dedupe.run(dup.id)) !== null;
  // complete checks for both records
  answer = JSON.stringify({ containsPersonalData: true, personalValues: [NAME, PHONE] });
  await service.run(dup.item.id);
  answer = JSON.stringify({ containsPersonalData: false, personalValues: [] });
  await service.run(target.item.id);
  // the target itself is clean: only the duplicate's risk can make the survivor risky after the merge
  await prisma.record.update({ where: { id: target.id }, data: { hasPersonalDataRisk: false } });
  const targetBefore = await prisma.record.findUnique({ where: { id: target.id } });
  const dupBefore = await prisma.record.findUnique({ where: { id: dup.id } });
  out.combined.certified = targetBefore.piiCheckedVersion === targetBefore.version && dupBefore.piiCheckedVersion === dupBefore.version;
  out.combined.dupRisk = dupBefore.hasPersonalDataRisk;
  out.combined.targetRiskBefore = targetBefore.hasPersonalDataRisk;
  // same notice: fold the duplicate into the target (a corrigendum would also copy evidence)
  await new RecordPipelineRepository(prisma).mergeDuplicate(target.id, dup.id, false);
  const merged = await prisma.record.findUnique({ where: { id: target.id } });
  const movedItems = await prisma.intakeItem.findMany({ where: { recordId: target.id } });
  out.combined.afterMerge = { versionMoved: merged.version > targetBefore.version, uncertified: merged.piiCheckedAt === null && merged.piiCheckedVersion === null,
    riskCarried: merged.hasPersonalDataRisk === true, dupDeleted: (await prisma.record.findUnique({ where: { id: dup.id } })).deletedAt !== null,
    intakeItems: movedItems.length };
  out.combined.advancedWhileStale = (await dedupe.run(target.id)) !== null;
  // the re-check reads BOTH documents and re-certifies at the new version
  answer = JSON.stringify({ containsPersonalData: false, personalValues: [] });
  const reads = [];
  const recheck = new PiiService(
    new IntakeItemRepository(prisma), new DocumentRepository(prisma), new RecordRepository(prisma),
    { get: async () => Buffer.from('png') },
    new AiCallService(new MockAiClient((req) => { reads.push(req.task); return answer; })), config, events,
  );
  await recheck.run(target.item.id);
  const rechecked = await prisma.record.findUnique({ where: { id: target.id } });
  out.combined.recheck = { documentsRead: reads.length, certifiedAtCurrent: rechecked.piiCheckedVersion === rechecked.version && rechecked.piiCheckedAt !== null,
    riskStillCarried: rechecked.hasPersonalDataRisk === true, bothDocsFlagged: (await prisma.document.findMany({ where: { id: { in: [target.doc.id, dup.doc.id] } } })).every((d) => d.containsPersonalData) };
  out.combined.advancesAfterRecheck = (await dedupe.run(target.id)) !== null;

  // stale snapshot: the record changes while the model runs; nothing is written or certified
  for (const [label, change] of [
    ['version', { version: { increment: 1 } }],
    ['published', { lifecycle: 'published', publishedAt: new Date() }],
  ]) {
    const d = await seed('सूची');
    answer = JSON.stringify({ containsPersonalData: true, personalValues: [NAME, PHONE] });
    const racing = new PiiService(
      new IntakeItemRepository(prisma), new DocumentRepository(prisma), new RecordRepository(prisma),
      { get: async () => Buffer.from('png') },
      new AiCallService(new MockAiClient(async () => {
        await prisma.record.update({ where: { id: d.id }, data: change });
        return answer;
      })), config, events,
    );
    const slugBefore = (await state(d)).rec.slug;
    let reason = null;
    try { await racing.run(d.item.id); } catch (e) { reason = e instanceof PiiStaleSnapshotError ? 'stale' : String(e); }
    const after = await state(d);
    out['stale_' + label] = { reason, summaryKept: after.rec.summaryHi.includes(NAME), evidenceKept: after.rec.evidence.length === 2,
      unchecked: after.rec.piiCheckedAt === null && after.rec.piiCheckedVersion === null, risk: after.rec.hasPersonalDataRisk,
      docFlag: after.doc.containsPersonalData, slugKept: after.rec.slug === slugBefore, itemKept: after.item.rawText.includes(NAME) };
  }

  console.log(JSON.stringify(out));
  await prisma.$disconnect();
})().catch((error) => { console.error(String(error.stack ?? error)); process.exit(1); });
`;

describe('pii step on the real database', () => {
  beforeAll(() => {
    execSync('pnpm exec prisma migrate deploy', { cwd: apiDir, env: testEnv(), stdio: 'pipe' });
  });

  it('persists completion with the stripped state, fails closed, retries and is atomic', () => {
    const out = execFileSync(process.execPath, ['-e', SCRIPT], {
      cwd: apiDir,
      env: testEnv(),
      encoding: 'utf8',
    });
    const result = JSON.parse(out.trim().split('\n').pop()!);
    expect(result.success).toMatchObject({
      checked: true,
      risk: true,
      docFlag: true,
      itemError: null,
      leaks: false,
      evidence: ['lastDate'],
      slugOpaque: true,
      emitted: 1,
    });
    expect(result.incomplete).toMatchObject({
      threw: 'model_output_invalid',
      checked: null,
      risk: true,
      docFlag: true,
      itemError: 'pii_incomplete:model_output_invalid',
      leaks: false,
      emitted: 1,
    });
    expect(result.retry).toMatchObject({ checked: true, itemError: null, risk: true, emitted: 2 });
    expect(result.monotonic).toEqual({ risk: true, docFlag: true });
    const untouched = {
      reason: 'stale',
      summaryKept: true,
      evidenceKept: true,
      unchecked: true,
      risk: false,
      docFlag: false,
      slugKept: true,
      itemKept: true,
    };
    expect(result.stale_version).toEqual(untouched);
    expect(result.stale_published).toEqual(untouched);
    expect(result.atomic).toEqual({
      failedForMissingIntake: true,
      notStale: true,
      titleKept: true,
      evidenceKept: true,
      versionKept: true,
      risk: false,
      docFlag: false,
      unchecked: true,
    });
    expect(result.concurrent).toEqual({
      fulfilled: 1,
      stale: 1,
      versionMovedOnce: true,
      certifiedAtCurrent: true,
      titleFromWinner: true,
      staleAfterChange: true,
    });
    expect(result.combined).toEqual({
      pendingAdvanced: false,
      pendingMerged: false,
      incompleteAdvanced: false,
      certified: true,
      dupRisk: true,
      targetRiskBefore: false,
      afterMerge: {
        versionMoved: true,
        uncertified: true,
        riskCarried: true,
        dupDeleted: true,
        intakeItems: 2,
      },
      advancedWhileStale: false,
      recheck: {
        documentsRead: 2,
        certifiedAtCurrent: true,
        riskStillCarried: true,
        bothDocsFlagged: true,
      },
      advancesAfterRecheck: true,
    });
  }, 180_000);
});
