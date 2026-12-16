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

  // atomic: a failure inside the transaction leaves the record, evidence and flags untouched
  const c = await seed('सूची');
  const before = await state(c);
  let failed = false;
  try {
    await new RecordRepository(prisma).applyPii(c.id,
      { titleHi: 'changed', summaryHi: null, whatToDoHi: null, issuingBody: null, tags: [], suggestedAudiences: [],
        suggestedAreas: [], hasPersonalDataRisk: true, evidenceQuotes: [], evidenceDeleteIds: before.rec.evidence.map((e) => e.id) },
      { documentId: c.doc.id, flagDocument: true, intakeItemId: randomUUID(),
        intakeUpdate: { rawText: null, promptVersion: 'x', model: 'x', tokensIn: 0, tokensOut: 0, error: null }, complete: true });
  } catch (e) { failed = true; }
  const after = await state(c);
  out.atomic = { failed, titleKept: after.rec.titleHi === before.rec.titleHi, evidenceKept: after.rec.evidence.length === 2,
    risk: after.rec.hasPersonalDataRisk, docFlag: after.doc.containsPersonalData, unchecked: after.rec.piiCheckedAt === null };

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
      failed: true,
      titleKept: true,
      evidenceKept: true,
      risk: false,
      docFlag: false,
      unchecked: true,
    });
  }, 180_000);
});
