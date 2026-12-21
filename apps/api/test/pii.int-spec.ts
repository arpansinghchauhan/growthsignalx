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
const { DedupeJob } = require('./dist/modules/processing/jobs/dedupe.job');
const { ScoreService } = require('./dist/modules/processing/services/score.service');
const { PiiJob } = require('./dist/modules/processing/jobs/pii.job');
const { PipelineStaleError } = require('./dist/modules/processing/repositories/record-pipeline.repository');
const path = require('node:path');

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
  const snap = (r) => ({ id: r.id, version: r.version, lifecycle: r.lifecycle, publishedAt: r.publishedAt });
  const live = (id) => prisma.record.findUnique({ where: { id }, include: { evidence: true } });
  const certify = async (s) => {
    answer = JSON.stringify({ containsPersonalData: false, personalValues: [] });
    await service.run(s.item.id);
  };
  const pipeline = new RecordPipelineRepository(prisma);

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
      { expected: { version: before.rec.version, updatedAt: before.rec.updatedAt, lifecycle: before.rec.lifecycle, publishedAt: before.rec.publishedAt },
        documentIds: [c.doc.id], flagDocuments: true,
        intakeUpdates: [{ intakeItemId: missingIntake,
          data: { rawText: null, promptVersion: 'x', model: 'x', tokensIn: 0, tokensOut: 0 } }],
        complete: true, contentFrozen: false });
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
    { expected: { version: base.rec.version, updatedAt: base.rec.updatedAt, lifecycle: base.rec.lifecycle, publishedAt: base.rec.publishedAt },
      documentIds: [e.doc.id], flagDocuments: false,
      intakeUpdates: [{ intakeItemId: e.item.id, data: { rawText: null, promptVersion: 'x', model: 'x', tokensIn: 0, tokensOut: 0 } }],
      complete: true, contentFrozen: false });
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
  await new RecordPipelineRepository(prisma).mergeDuplicate(snap(targetBefore), { id: dup.id, version: dupBefore.version }, false);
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

  // ---- review round 3 regressions ----
  // published target + correction: the live evidence is NOT replaced; the correction stays pending on the superseded record
  const pt = await seed('सूची'); const pd = await seed('सूची');
  await certify(pt); await certify(pd);
  await prisma.record.update({ where: { id: pt.id }, data: { lifecycle: 'published', publishedAt: new Date() } });
  await prisma.recordFieldEvidence.updateMany({ where: { recordId: pd.id, fieldName: 'lastDate' }, data: { value: '2027-01-31' } });
  const ptRow = await live(pt.id); const pdRow = await live(pd.id);
  const pub = await pipeline.mergeDuplicate(snap(ptRow), { id: pd.id, version: pdRow.version }, true);
  const ptAfter = await live(pt.id); const pdAfter = await live(pd.id);
  out.published = { pending: pub.pendingCorrection, applied: pub.evidenceApplied,
    liveEvidenceKept: ptAfter.evidence.find((e) => e.fieldName === 'lastDate').value === '2026-12-31',
    incomingKept: pdAfter.evidence.find((e) => e.fieldName === 'lastDate').value === '2027-01-31',
    duplicateDeleted: pdAfter.deletedAt !== null, slugKept: ptAfter.slug === ptRow.slug, stillPublished: ptAfter.lifecycle === 'published',
    certificateCleared: ptAfter.piiCheckedAt === null && ptAfter.version === ptRow.version + 1 };
  // the same correction on an unpublished target IS applied (existing behaviour)
  const ut = await seed('सूची'); const ud = await seed('सूची');
  await certify(ut); await certify(ud);
  await prisma.recordFieldEvidence.updateMany({ where: { recordId: ud.id, fieldName: 'lastDate' }, data: { value: '2027-01-31' } });
  const utRow = await live(ut.id); const udRow = await live(ud.id);
  const unpub = await pipeline.mergeDuplicate(snap(utRow), { id: ud.id, version: udRow.version }, true);
  out.unpublished = { applied: unpub.evidenceApplied, pending: unpub.pendingCorrection,
    value: (await live(ut.id)).evidence.find((e) => e.fieldName === 'lastDate').value };

  // a stale merge writes nothing: the duplicate changed after dedupe read it, then the target moved
  const s1t = await seed('सूची'); const s1d = await seed('सूची');
  await certify(s1t); await certify(s1d);
  const s1tRow = await live(s1t.id); const s1dRow = await live(s1d.id);
  await prisma.record.update({ where: { id: s1d.id }, data: { version: { increment: 1 } } }); // a pii write after the read
  let staleDup = null;
  try { await pipeline.mergeDuplicate(snap(s1tRow), { id: s1d.id, version: s1dRow.version }, false); } catch (e) { staleDup = e instanceof PipelineStaleError; }
  const s2t = await seed('सूची'); const s2d = await seed('सूची');
  await certify(s2t); await certify(s2d);
  const s2tRow = await live(s2t.id); const s2dRow = await live(s2d.id);
  await prisma.record.update({ where: { id: s2t.id }, data: { version: { increment: 1 } } }); // the target moved
  let staleTarget = null;
  try { await pipeline.mergeDuplicate(snap(s2tRow), { id: s2d.id, version: s2dRow.version }, false); } catch (e) { staleTarget = e instanceof PipelineStaleError; }
  out.staleMerge = { staleDup, staleTarget,
    dupAlive: (await live(s1d.id)).deletedAt === null && (await live(s2d.id)).deletedAt === null,
    dupClaimRolledBack: (await live(s2d.id)).deletedAt === null,
    intakeKept: (await prisma.intakeItem.findUnique({ where: { id: s2d.item.id } })).recordId === s2d.id,
    targetUntouched: (await live(s1t.id)).version === s1tRow.version };

  // score is guarded at the write: a moved or uncertified record is not scored and no event is emitted
  const scored = [];
  events.on('processing.record.scored', (e) => scored.push(e.recordId));
  const scoring = new ScoreService(pipeline, { configDir: path.join(process.cwd(), '..', '..', 'config') }, events);
  const sc = await seed('सूची');
  await prisma.record.update({ where: { id: sc.id }, data: { contentType: 'benefit', pillar: 'money_benefit' } });
  await prisma.recordFieldEvidence.updateMany({ where: { recordId: sc.id, fieldName: 'lastDate' }, data: { value: '2020-01-01' } });
  await scoring.run(sc.id); // never certified
  const unchecked = await live(sc.id);
  await certify(sc);
  await scoring.run(sc.id); // certified
  const checkedRow = await live(sc.id);
  const savedFalse = await pipeline.saveScore(sc.id, { attentionScore: 1, urgencyLane: 'deep', availability: 'open' }, checkedRow.version - 1);
  await prisma.record.update({ where: { id: sc.id }, data: { version: { increment: 1 } } }); // moved after the read
  const savedStale = await pipeline.saveScore(sc.id, { attentionScore: 2, urgencyLane: 'deep', availability: 'open' }, checkedRow.version);
  const movedRow = await live(sc.id);
  scored.length = 0;
  await scoring.run(sc.id); // now uncertified (version moved)
  // the nightly pass changes availability only, without a certificate, and emits nothing
  await prisma.record.update({ where: { id: sc.id }, data: { availability: 'open' } });
  await scoring.refreshAll();
  const nightly = await live(sc.id);
  out.score = { uncheckedNotScored: unchecked.attentionScore === 0 || unchecked.attentionScore === null || unchecked.attentionScore === undefined,
    certifiedScored: checkedRow.attentionScore !== unchecked.attentionScore || checkedRow.availability !== unchecked.availability,
    savedOldVersion: savedFalse, savedMoved: savedStale, scoreUnchangedByRefusals: movedRow.attentionScore === checkedRow.attentionScore,
    noEventForUncertified: scored.length === 0, nightlyClosed: nightly.availability === 'closed', nightlyKeptScore: nightly.attentionScore === checkedRow.attentionScore };

  // recovery: the merge committed but the re-check could not be queued; the duplicate is gone, so only the sweep query finds it
  const recoveryLink = 'https://example.invalid/scheme/' + randomUUID();
  const rt = await seed('सूची'); const rd = await seed('सूची');
  for (const s of [rt, rd]) {
    await prisma.recordFieldEvidence.create({ data: { recordId: s.id, fieldName: 'officialLink', value: recoveryLink, documentId: s.doc.id, pageNumber: 1, extractedBy: 'model', quote: 'q' } });
    await prisma.record.update({ where: { id: s.id }, data: { issuingBody: 'Recovery Body ' + recoveryLink } });
  }
  await certify(rt); await certify(rd);
  const dedupeSvc = new DedupeService(pipeline, events);
  const failingQueue = { enqueue: async () => { throw new Error('queue down'); } };
  const job = new DedupeJob(dedupeSvc, failingQueue, { name: 'processing.score' }, { name: 'processing.pii' }, new IntakeItemRepository(prisma));
  let jobError = null;
  try { await job.handle({ recordId: rd.id }); } catch (e) { jobError = e.message; }
  const retried = await dedupeSvc.run(rd.id); // a retry of the job finds nothing: the duplicate is already folded
  const survivor = await live(rt.id);
  const never = new Date(Date.now() + 3600_000);
  const stuck = await pipeline.findUncertified(never, 1000);
  const mine = stuck.find((r) => r.recordId === rt.id);
  // an incomplete check is swept only while its attempts at THIS version are below the bound; a certified or deleted record never
  answer = 'not json';
  const inc = await seed('सूची');
  try { await service.run(inc.item.id); } catch (e) { /* incomplete */ }
  const incSweptWhileBounded = (await pipeline.findUncertified(never, 1000)).some((x) => x.recordId === inc.id);
  for (let i = 0; i < 2; i++) { try { await service.run(inc.item.id); } catch (e) { /* incomplete */ } }
  out.recovery = { jobFailed: jobError === 'queue down', retryFindsNothing: retried === null, survivorUncertified: survivor.piiCheckedAt === null,
    swept: mine !== undefined && mine.version === survivor.version, sweptItemOnSurvivor: mine ? (await prisma.intakeItem.findUnique({ where: { id: mine.intakeItemId } })).recordId === rt.id : false,
    duplicateNotSwept: !stuck.some((r) => r.recordId === rd.id),
    incompleteSweptWhileBounded: incSweptWhileBounded,
    incompleteTerminalNotSwept: !(await pipeline.findUncertified(never, 1000)).some((x) => x.recordId === inc.id),
    certifiedNotSwept: !stuck.some((r) => r.recordId === s1t.id) };
  answer = JSON.stringify({ containsPersonalData: false, personalValues: [] });
  await service.run(mine.intakeItemId); // the sweeper's job: re-check both documents at the current version
  const recovered = await live(rt.id);
  out.recovery.recertified = recovered.piiCheckedVersion === recovered.version && recovered.piiCheckedAt !== null;
  out.recovery.noLongerSwept = !(await pipeline.findUncertified(never, 1000)).some((r) => r.recordId === rt.id);
  out.recovery.dedupeAdvances = (await dedupeSvc.run(rt.id)) !== null;

  // coverage: a document reachable only through a RecordSource (no intake link) is read and flagged too
  const cv = await seed('सूची');
  const orphanSha = randomUUID().replace(/-/g, '');
  const orphan = await prisma.document.create({ data: { sourceId: source.id, originUrl: 'https://example.invalid/' + orphanSha,
    fetchedAt: new Date(), sha256: orphanSha, mimeType: 'application/pdf', storageKey: 'k/' + orphanSha, sizeBytes: 3, pageCount: 1, pageImageKeys: ['p/1.png'] } });
  await prisma.recordSource.create({ data: { recordId: cv.id, sourceId: source.id, documentId: orphan.id, tier: 'D', role: 'supporting' } });
  const coverageReads = [];
  const covering = new PiiService(new IntakeItemRepository(prisma), new DocumentRepository(prisma), new RecordRepository(prisma),
    { get: async () => Buffer.from('png') },
    new AiCallService(new MockAiClient((r) => { coverageReads.push(1); return JSON.stringify({ containsPersonalData: true, personalValues: [NAME] }); })), config, events);
  await covering.run(cv.item.id);
  const cvRow = await live(cv.id);
  out.coverage = { documentsRead: coverageReads.length, orphanFlagged: (await prisma.document.findUnique({ where: { id: orphan.id } })).containsPersonalData,
    certified: cvRow.piiCheckedVersion === cvRow.version && cvRow.piiCheckedAt !== null };

  // a flagged-but-empty document is not masked by another that lists names (per-document check on the real database)
  const mk = await seed('सूची');
  const mk2 = await seed('सूची');
  await prisma.intakeItem.update({ where: { id: mk2.item.id }, data: { recordId: mk.id } });
  let n = 0;
  const masking = new PiiService(new IntakeItemRepository(prisma), new DocumentRepository(prisma), new RecordRepository(prisma),
    { get: async () => Buffer.from('png') },
    new AiCallService(new MockAiClient(() => JSON.stringify(++n === 1 ? { containsPersonalData: true, personalValues: [NAME] } : { containsPersonalData: true, personalValues: [] }))), config, events);
  let maskReason = null;
  try { await masking.run(mk.item.id); } catch (e) { maskReason = e instanceof PiiIncompleteError ? e.reason : String(e); }
  const mkRow = await live(mk.id);
  out.masking = { reason: maskReason, certified: mkRow.piiCheckedAt !== null, risk: mkRow.hasPersonalDataRisk };

  // ---- review round 4 regressions ----
  const mkService = (responder) => new PiiService(new IntakeItemRepository(prisma), new DocumentRepository(prisma), new RecordRepository(prisma),
    { get: async () => Buffer.from('png') }, new AiCallService(new MockAiClient(responder)), config, events);
  const publicState = (row) => JSON.stringify({ t: row.titleHi, s: row.summaryHi, w: row.whatToDoHi, b: row.issuingBody, slug: row.slug,
    lifecycle: row.lifecycle, publishedAt: row.publishedAt, tags: row.tags,
    evidence: row.evidence.map((e) => [e.fieldName, e.value, e.quote, e.verified]).sort() });
  const deduped = [];
  events.on('processing.record.deduped', (e) => deduped.push(e));
  const queued = [];
  const capture = { enqueue: async (j, d) => { queued.push([j.name, d]); return 'id'; } };

  // published target + overlapping names: the FULL path merge -> re-check -> dedupe never changes public state
  const pubLink = 'https://example.invalid/pub/' + randomUUID();
  const P = await seed('सूची');
  const D = await seed('शुद्धिपत्र सूची');
  for (const s of [P, D]) {
    await prisma.recordFieldEvidence.create({ data: { recordId: s.id, fieldName: 'officialLink', value: pubLink, documentId: s.doc.id, pageNumber: 1, extractedBy: 'model', quote: 'q' } });
    await prisma.record.update({ where: { id: s.id }, data: { issuingBody: 'Public Body ' + pubLink } });
  }
  answer = JSON.stringify({ containsPersonalData: true, personalValues: [NAME, PHONE] });
  await service.run(D.item.id); // the incoming source is certified (its own text is stripped)
  await prisma.record.update({ where: { id: P.id }, data: { slug: 'public-' + P.id.slice(0, 8), lifecycle: 'published', publishedAt: new Date(), piiCheckedAt: new Date(), piiCheckedVersion: 1 } });
  const pBefore = await live(P.id);
  const publicBefore = publicState(pBefore);
  deduped.length = 0; queued.length = 0;
  const pubJob = new DedupeJob(dedupeSvc, capture, { name: 'processing.score' }, { name: 'processing.pii' }, new IntakeItemRepository(prisma));
  await pubJob.handle({ recordId: D.id });
  const mergedEvent = deduped[0];
  const pubRecheck = queued.find((q) => q[0] === 'processing.pii');
  let pubError = null;
  await prisma.document.updateMany({ where: { id: { in: [P.doc.id, D.doc.id] } }, data: { containsPersonalData: false } });
  answer = JSON.stringify({ containsPersonalData: true, personalValues: [NAME, PHONE] });
  const checkedBefore = emitted.length;
  try { await service.run(pubRecheck[1].intakeItemId, { recordId: pubRecheck[1].recordId, recordVersion: pubRecheck[1].recordVersion }); } catch (e) { pubError = e instanceof PiiIncompleteError ? e.reason + ':' + e.terminal : String(e); }
  const pAfter = await live(P.id);
  const audit = await prisma.auditLog.findMany({ where: { entityType: 'Record', entityId: P.id } });
  const pItems = await prisma.intakeItem.findMany({ where: { recordId: P.id } });
  const dRow = await live(D.id);
  scored.length = 0;
  await scoring.run(P.id);
  const swept = (await pipeline.findUncertified(never, 1000)).some((x) => x.recordId === P.id);
  out.publishedPath = { mergedPending: mergedEvent && mergedEvent.pendingCorrection === true && mergedEvent.supersededRecordId === D.id,
    recheckQueuedForVersion: pubRecheck && pubRecheck[1].recordVersion === pBefore.version + 1,
    result: pubError, publicStateUnchanged: publicState(pAfter) === publicBefore,
    notCertified: pAfter.piiCheckedAt === null, riskFlagged: pAfter.hasPersonalDataRisk === true,
    docsFlagged: (await prisma.document.findMany({ where: { id: { in: [P.doc.id, D.doc.id] } } })).every((d) => d.containsPersonalData),
    markers: pItems.map((i) => i.error).filter(Boolean).every((e) => e === 'pii_incomplete:published_content_needs_review#3@v' + pAfter.version) && pItems.some((i) => i.error),
    noCheckedEvent: emitted.length === checkedBefore,
    dedupeBlocked: (await dedupeSvc.run(P.id)) === null, scoreBlocked: scored.length === 0 && pAfter.attentionScore === pBefore.attentionScore,
    notSwept: swept === false,
    durableAssociation: audit.some((a) => a.action === 'record.merge.pending_correction' && a.after.supersededRecordId === D.id),
    incomingEvidenceRetained: dRow.deletedAt !== null && dRow.evidence.some((e) => e.fieldName === 'lastDate'),
    liveLastDateKept: pAfter.evidence.find((e) => e.fieldName === 'lastDate').value === '2026-12-31' };

  // recovery: history at an EARLIER version never blocks; the current version's terminal marker does; recent attempts back off
  const setErr = (s, error) => prisma.intakeItem.update({ where: { id: s.item.id }, data: { error } });
  const H = await seed('सूची');
  await setErr(H, 'pii_incomplete:model_output_invalid#3@v0'); // history at version 0
  const H2 = await seed('सूची'); await setErr(H2, 'pii_incomplete:model_output_invalid#3@v1'); // terminal at the current version
  const H3 = await seed('सूची'); await setErr(H3, 'pii_failed:Error#2@v1'); // attempts left
  const sweptIds = (await pipeline.findUncertified(never, 5000)).map((x) => x.recordId);
  await prisma.record.update({ where: { id: H2.id }, data: { version: { increment: 1 } } }); // a merge-like change makes the marker history
  const afterChange = (await pipeline.findUncertified(never, 5000)).map((x) => x.recordId);
  await prisma.record.update({ where: { id: H3.id }, data: { updatedAt: new Date(Date.now() - 2 * 3600_000) } });
  const cutoff = new Date(Date.now() - 30 * 60_000);
  const backoffBefore = (await pipeline.findUncertified(cutoff, 5000)).some((x) => x.recordId === H3.id);
  await prisma.intakeItem.update({ where: { id: H3.item.id }, data: { updatedAt: new Date(Date.now() - 2 * 3600_000) } });
  const backoffAfter = (await pipeline.findUncertified(cutoff, 5000)).some((x) => x.recordId === H3.id);
  out.sweepRules = { historicDoesNotBlock: sweptIds.includes(H.id), currentTerminalBlocks: !sweptIds.includes(H2.id),
    attemptsLeftSwept: sweptIds.includes(H3.id), laterVersionReleases: afterChange.includes(H2.id),
    recentAttemptBacksOff: backoffBefore === false, oldAttemptSwept: backoffAfter === true };

  // certified and obsolete work makes NO model call and changes nothing
  let calls = 0;
  const counting = mkService(() => { calls += 1; return JSON.stringify({ containsPersonalData: false, personalValues: [] }); });
  const C = await seed('सूची'); await certify(C);
  const cRow = await live(C.id);
  calls = 0;
  await counting.run(C.item.id); await counting.run(C.item.id, { recordVersion: cRow.version }); await counting.run(C.item.id, { recordVersion: cRow.version - 1 });
  const cAfter = await live(C.id);
  const O = await seed('सूची'); const oRow = await live(O.id);
  await counting.run(O.item.id, { recordVersion: oRow.version + 5 });
  const oAfter = await live(O.id);
  out.noRepeat = { certifiedCalls: calls, certifiedVersionSame: cAfter.version === cRow.version && cAfter.piiCheckedVersion === cRow.piiCheckedVersion,
    obsoleteCalls: calls, obsoleteUntouched: oAfter.version === oRow.version && oAfter.piiCheckedAt === null && oAfter.summaryHi === oRow.summaryHi };

  // an exception before anything is saved: bounded, durable, terminal at the version, and released by a later version
  let modelCalls = 0;
  const failing = mkService(() => { modelCalls += 1; throw new Error('model down'); });
  const failJob = new PiiJob(failing);
  const F = await seed('सूची'); const fRow = await live(F.id);
  const results = [];
  for (let i = 0; i < 5; i++) {
    try { await failJob.handle({ intakeItemId: F.item.id, recordVersion: fRow.version }); results.push('done'); break; } catch (e) { results.push('retry'); }
  }
  const fAfter = await live(F.id);
  const fItem = await prisma.intakeItem.findUnique({ where: { id: F.item.id } });
  const fSwept = (await pipeline.findUncertified(never, 5000)).some((x) => x.recordId === F.id);
  await prisma.record.update({ where: { id: F.id }, data: { version: { increment: 1 } } });
  const fReleased = (await pipeline.findUncertified(never, 5000)).some((x) => x.recordId === F.id);
  out.exceptions = { results, modelCalls, marker: fItem.error, recordUntouched: fAfter.version === fRow.version && fAfter.summaryHi === fRow.summaryHi,
    sweptWhenTerminal: fSwept, releasedByLaterVersion: fReleased };

  // ---- review round 6: identity of the attempt, atomic terminal bound ----
  const records = new RecordRepository(prisma);
  const markersOf = async (recordId) => (await prisma.intakeItem.findMany({ where: { recordId }, orderBy: { id: 'asc' } })).map((i) => i.error);
  const gateOf = () => { let open; const promise = new Promise((resolve) => (open = resolve)); return { promise, open }; };

  // (a) a version-N failure that arrives after the record moved to N+1 charges nothing to N+1
  const gA = gateOf(); let aStarted = false;
  const lateFail = mkService(async () => { aStarted = true; await gA.promise; throw new Error('model down'); });
  const A = await seed('सूची');
  const aRun = lateFail.run(A.item.id, { recordId: A.id, recordVersion: 1 }).then(() => 'ok', (e) => e.constructor.name + ':' + e.terminal);
  while (!aStarted) await new Promise((resolve) => setTimeout(resolve, 20));
  const reservedMarkers = await markersOf(A.id);
  await prisma.record.update({ where: { id: A.id }, data: { version: { increment: 1 } } }); // a merge/edit while the model is pending
  gA.open();
  const aResult = await aRun;
  const aRow = await live(A.id);
  const afterLate = await markersOf(A.id);
  const aNext = await records.reserveAttempt(A.id, A.item.id, aRow.version, 3);
  out.identity = { reservedBeforeModel: reservedMarkers[0] === 'pii_attempt:started#1@v1', lateFailureResult: aResult,
    newVersionBudgetUntouched: aNext.status === 'reserved' && aNext.attempt === 1,
    certificateUntouched: aRow.piiCheckedAt === null && aRow.version === 2,
    lateFailureWroteNothing: afterLate.length === 1 && afterLate[0] === 'pii_attempt:started#1@v1' };

  // (b) the intake item is relinked to a survivor while the model is pending: the survivor is not charged
  const gB = gateOf(); let bStarted = false;
  const relinkFail = mkService(async () => { bStarted = true; await gB.promise; throw new Error('model down'); });
  const B = await seed('सूची'); const B2 = await seed('दूसरी सूची');
  const bRun = relinkFail.run(B.item.id, { recordId: B.id, recordVersion: 1 }).then(() => 'ok', (e) => e.constructor.name);
  while (!bStarted) await new Promise((resolve) => setTimeout(resolve, 20));
  await prisma.intakeItem.update({ where: { id: B.item.id }, data: { recordId: B2.id } });
  gB.open();
  const bResult = await bRun;
  const b2Items = await markersOf(B2.id);
  const bNext = await records.reserveAttempt(B2.id, B2.item.id, 1, 3);
  out.relink = { result: bResult, survivorNotCharged: b2Items.every((m) => !m || !m.startsWith('pii_failed')), survivorStillReservable: bNext.status === 'reserved' };
  // a job queued for the old record, run after the relink, is a no-op
  let relinkCalls = 0;
  const afterRelink = mkService(() => { relinkCalls += 1; return JSON.stringify({ containsPersonalData: false, personalValues: [] }); });
  await afterRelink.run(B.item.id, { recordId: B.id, recordVersion: 1 });
  out.relink.staleJobCalls = relinkCalls;

  // (c) duplicate and concurrent work: the attempt reservation is atomic, so the bound holds at 3 whatever the number of jobs
  const E = await seed('सूची');
  const reservations = await Promise.all(Array.from({ length: 8 }, () => records.reserveAttempt(E.id, E.item.id, 1, 3)));
  const attemptsGranted = reservations.filter((x) => x.status === 'reserved').map((x) => x.attempt).sort();
  let concurrentCalls = 0;
  const concurrent = mkService(async () => { concurrentCalls += 1; await new Promise((resolve) => setTimeout(resolve, 60)); throw new Error('model down'); });
  const G = await seed('सूची');
  const concurrentRuns = await Promise.allSettled(Array.from({ length: 8 }, () => concurrent.run(G.item.id, { recordId: G.id, recordVersion: 1 })));
  const gMarkers = await markersOf(G.id);
  const callsAtTerminal = concurrentCalls;
  await concurrent.run(G.item.id, { recordId: G.id, recordVersion: 1 }); // terminal re-enqueue
  await concurrent.run(G.item.id); // the old unversioned payload
  const gRow = await live(G.id);
  out.atomicBound = { grantedAttempts: attemptsGranted, terminalRefusals: reservations.filter((x) => x.status === 'terminal').length,
    modelCallsUnderConcurrency: callsAtTerminal, rejected: concurrentRuns.filter((x) => x.status === 'rejected').length,
    terminalMarker: gMarkers[0], noCallsAfterTerminal: concurrentCalls === callsAtTerminal, versionUnchanged: gRow.version === 1 };

  // (d) a stale incomplete writer can neither lower the counter nor overwrite a later marker; an obsolete version writes nothing
  const H5 = await seed('सूची');
  await records.recordPiiOutcome({ recordId: H5.id, version: 1, attempt: 3 }, { kind: 'failed', reason: 'Error', attempts: 3 });
  const lowered = await records.recordPiiOutcome({ recordId: H5.id, version: 1, attempt: 1 }, { kind: 'incomplete', reason: 'model_output_invalid', attempts: 1 });
  const obsolete = await records.recordPiiOutcome({ recordId: H5.id, version: 7, attempt: 1 }, { kind: 'failed', reason: 'Error', attempts: 1 });
  const gone = await records.recordPiiOutcome({ recordId: randomUUID(), version: 1, attempt: 1 }, { kind: 'failed', reason: 'Error', attempts: 1 });
  out.staleWriters = { staleWriteAccepted: lowered, markerKept: (await markersOf(H5.id))[0], obsoleteWrote: obsolete, missingRecordWrote: gone };

  // (e) a second intake item of the same record shares the attempt budget (no aliasing), and a certified record refuses reservation
  const I = await seed('सूची');
  const I2doc = await seed('दूसरी'); // a second intake item needs its own document
  const I2 = await prisma.intakeItem.update({ where: { id: I2doc.item.id }, data: { recordId: I.id } });
  const firstTwo = [await records.reserveAttempt(I.id, I.item.id, 1, 3), await records.reserveAttempt(I.id, I2.id, 1, 3)];
  const third = await records.reserveAttempt(I.id, I.item.id, 1, 3);
  const fourth = await records.reserveAttempt(I.id, I2.id, 1, 3);
  const J = await seed('सूची'); await certify(J);
  out.sharedBudget = { attempts: [firstTwo[0].attempt, firstTwo[1].attempt, third.attempt], fourth: fourth.status,
    certifiedRefused: (await records.reserveAttempt(J.id, J.item.id, 1, 3)).status, wrongLink: (await records.reserveAttempt(I.id, J.item.id, 1, 3)).status };

  // ---- review round 7: overlapping checks never restore text an earlier overlapping check stripped ----
  const O1 = await seed('सूची'); const O2doc = await seed('दूसरी');
  await prisma.intakeItem.update({ where: { id: O2doc.item.id }, data: { recordId: O1.id } });
  const found = JSON.stringify({ containsPersonalData: true, personalValues: [NAME, PHONE] });
  const clean2 = JSON.stringify({ containsPersonalData: false, personalValues: [] });
  const gO = gateOf(); let oStarted = false;
  let bCalls = 0;
  // B reads the record (version N) while the text still holds the name, and its model answer (no names) arrives LATE
  const stale = mkService(async () => { oStarted = true; bCalls += 1; await gO.promise; return clean2; });
  const staleRun = stale.run(O1.item.id, { recordId: O1.id }).then(() => 'ok', (e) => e.constructor.name);
  while (!oStarted) await new Promise((resolve) => setTimeout(resolve, 20));
  // A overlaps: finds the name in one source, another source answers invalidly -> INCOMPLETE: strips, version stays N
  let aCall = 0;
  const first = mkService(() => (aCall++ === 0 ? found : 'not json'));
  let aOutcome = 'ok';
  try { await first.run(O1.item.id, { recordId: O1.id }); } catch (e) { aOutcome = e instanceof PiiIncompleteError ? e.reason : String(e); }
  const afterA = await live(O1.id);
  gO.open();
  const lateResult = await staleRun;
  const afterB = await live(O1.id);
  const text = (row) => JSON.stringify([row.titleHi, row.summaryHi, row.slug, row.evidence.map((e) => [e.quote, e.value])]);
  const itemsAfter = await prisma.intakeItem.findMany({ where: { recordId: O1.id } });
  // the retry reads the stripped state fresh and may then certify
  const retry = mkService(() => clean2);
  await retry.run(O1.item.id, { recordId: O1.id });
  const afterRetry = await live(O1.id);
  out.overlap = { incompleteFirst: aOutcome, nameGoneAfterIncomplete: !text(afterA).includes(NAME) && !text(afterA).includes(PHONE) && afterA.piiCheckedAt === null,
    versionKeptByIncomplete: afterA.version === 1, lateStaleWriterResult: lateResult,
    nothingRestored: text(afterB) === text(afterA) && afterB.version === afterA.version && afterB.piiCheckedAt === null,
    rawTextClean: itemsAfter.every((i) => !String(i.rawText).includes(NAME)),
    retryCertifies: afterRetry.piiCheckedVersion === afterRetry.version && !text(afterRetry).includes(NAME) };

  // the committed updatedAt is strictly past the snapshot even when the clock has not reached it (complete and incomplete writes)
  const clock = [];
  for (const complete of [true, false]) {
    const K = await seed('सूची');
    const future = new Date(Date.now() + 3600_000);
    await prisma.record.update({ where: { id: K.id }, data: { updatedAt: future } });
    const snap = await live(K.id);
    await new RecordRepository(prisma).applyPii(K.id,
      { titleHi: snap.titleHi, summaryHi: snap.summaryHi, whatToDoHi: null, issuingBody: null, tags: [], suggestedAudiences: [],
        suggestedAreas: [], hasPersonalDataRisk: false, evidenceQuotes: [], evidenceDeleteIds: [] },
      { expected: { version: snap.version, updatedAt: snap.updatedAt, lifecycle: snap.lifecycle, publishedAt: snap.publishedAt },
        documentIds: [K.doc.id], flagDocuments: false, intakeUpdates: [], complete, contentFrozen: false,
        outcome: complete ? null : { reason: 'model_output_invalid', attempts: 1 } });
    const done = await live(K.id);
    clock.push(done.updatedAt.getTime() > snap.updatedAt.getTime());
  }
  out.monotonicClock = clock;

  console.log(JSON.stringify(out));
  await prisma.$disconnect();
})().catch((error) => { console.error(String(error.stack ?? error)); process.exit(1); });
`;

describe('pii step on the real database', () => {
  beforeAll(() => {
    execSync('pnpm exec prisma migrate deploy', { cwd: apiDir, env: testEnv(), stdio: 'pipe' });
  });

  it('persists completion with the stripped state, fails closed, retries and is atomic', () => {
    const out = execFileSync(process.execPath, ['-'], {
      input: SCRIPT,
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
      itemError: 'pii_incomplete:model_output_invalid#1@v1',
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
    expect(result.published).toEqual({
      pending: true,
      applied: false,
      liveEvidenceKept: true,
      incomingKept: true,
      duplicateDeleted: true,
      slugKept: true,
      stillPublished: true,
      certificateCleared: true,
    });
    expect(result.unpublished).toEqual({ applied: true, pending: false, value: '2027-01-31' });
    expect(result.staleMerge).toEqual({
      staleDup: true,
      staleTarget: true,
      dupAlive: true,
      dupClaimRolledBack: true,
      intakeKept: true,
      targetUntouched: true,
    });
    expect(result.score).toEqual({
      uncheckedNotScored: true,
      certifiedScored: true,
      savedOldVersion: false,
      savedMoved: false,
      scoreUnchangedByRefusals: true,
      noEventForUncertified: true,
      nightlyClosed: true,
      nightlyKeptScore: true,
    });
    expect(result.recovery).toEqual({
      jobFailed: true,
      retryFindsNothing: true,
      survivorUncertified: true,
      swept: true,
      sweptItemOnSurvivor: true,
      duplicateNotSwept: true,
      incompleteSweptWhileBounded: true,
      incompleteTerminalNotSwept: true,
      certifiedNotSwept: true,
      recertified: true,
      noLongerSwept: true,
      dedupeAdvances: true,
    });
    expect(result.coverage).toEqual({ documentsRead: 2, orphanFlagged: true, certified: true });
    expect(result.masking).toEqual({
      reason: 'model_flagged_without_values',
      certified: false,
      risk: true,
    });
    expect(result.publishedPath).toEqual({
      mergedPending: true,
      recheckQueuedForVersion: true,
      result: 'published_content_needs_review:true',
      publicStateUnchanged: true,
      notCertified: true,
      riskFlagged: true,
      docsFlagged: true,
      markers: true,
      noCheckedEvent: true,
      dedupeBlocked: true,
      scoreBlocked: true,
      notSwept: true,
      durableAssociation: true,
      incomingEvidenceRetained: true,
      liveLastDateKept: true,
    });
    expect(result.sweepRules).toEqual({
      historicDoesNotBlock: true,
      currentTerminalBlocks: true,
      attemptsLeftSwept: true,
      laterVersionReleases: true,
      recentAttemptBacksOff: true,
      oldAttemptSwept: true,
    });
    expect(result.noRepeat).toEqual({
      certifiedCalls: 0,
      certifiedVersionSame: true,
      obsoleteCalls: 0,
      obsoleteUntouched: true,
    });
    expect(result.exceptions).toEqual({
      results: ['retry', 'retry', 'done'],
      modelCalls: 3,
      marker: 'pii_failed:Error#3@v1',
      recordUntouched: true,
      sweptWhenTerminal: false,
      releasedByLaterVersion: true,
    });
    expect(result.identity).toEqual({
      reservedBeforeModel: true,
      lateFailureResult: 'PiiFailedError:false',
      newVersionBudgetUntouched: true,
      certificateUntouched: true,
      lateFailureWroteNothing: true,
    });
    expect(result.relink).toEqual({
      result: 'PiiFailedError',
      survivorNotCharged: true,
      survivorStillReservable: true,
      staleJobCalls: 0,
    });
    expect(result.atomicBound).toEqual({
      grantedAttempts: [1, 2, 3],
      terminalRefusals: 5,
      modelCallsUnderConcurrency: 3,
      rejected: 3,
      terminalMarker: 'pii_failed:Error#3@v1',
      noCallsAfterTerminal: true,
      versionUnchanged: true,
    });
    expect(result.staleWriters).toEqual({
      staleWriteAccepted: true,
      markerKept: 'pii_failed:Error#3@v1',
      obsoleteWrote: false,
      missingRecordWrote: false,
    });
    expect(result.overlap).toEqual({
      incompleteFirst: 'model_output_invalid',
      nameGoneAfterIncomplete: true,
      versionKeptByIncomplete: true,
      lateStaleWriterResult: 'PiiStaleSnapshotError',
      nothingRestored: true,
      rawTextClean: true,
      retryCertifies: true,
    });
    expect(result.monotonicClock).toEqual([true, true]);
    expect(result.sharedBudget).toEqual({
      attempts: [1, 2, 3],
      fourth: 'terminal',
      certifiedRefused: 'obsolete',
      wrongLink: 'obsolete',
    });
  }, 180_000);
});
