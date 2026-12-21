import type { AppConfig } from '../../../core/config/app-config';
import type { QueueService } from '../../../core/queue/queue.service';
import type { StorageService } from '../../../core/storage/storage.service';
import type { DocumentRepository } from '../../collection/repositories/document.repository';
import type { SourceRepository } from '../../collection/repositories/source.repository';
import { AiCallService } from '../ai/ai-call.service';
import { MockAiClient, type MockResponder } from '../ai/mock-ai-client';
import { ExtractJob } from '../jobs/extract.job';
import type { IntakeItemRepository } from '../repositories/intake-item.repository';
import type { RecordRepository } from '../repositories/record.repository';
import { ExtractService } from '../services/extract.service';
import { RescueService } from '../services/rescue.service';
import { TriageService } from '../services/triage.service';
import { document, item } from './fakes';
import type { Document, IntakeItem } from '../../../core/database/generated/client';

export const config = {
  processing: {
    renderDpi: 170,
    renderMaxPages: 30,
    modelTriage: 'm-triage',
    modelExtract: 'm-extract',
    draftEditions: [] as string[],
  },
} as AppConfig;

export interface AiHarnessOptions {
  item?: IntakeItem | null;
  document?: Document | null;
  responder: MockResponder;
}

/** Triage, extract and rescue wired to fakes and a scripted model. */
export function aiHarness(options: AiHarnessOptions) {
  const current = options.item === undefined ? item({ status: 'in_processing' }) : options.item;
  const doc =
    options.document === undefined
      ? document({ pageImageKeys: ['pages/doc-1/001.png', 'pages/doc-1/002.png'], pageCount: 2 })
      : options.document;
  const client = new MockAiClient(options.responder);
  const ai = new AiCallService(client);
  const intakeRepo = {
    findById: jest.fn(async () => current),
    update: jest.fn(async () => undefined),
  };
  const documents = { findById: jest.fn(async () => doc) };
  const sources = {
    findById: jest.fn(async () => ({
      id: 'src-1',
      name: 'Kanpur DM',
      tier: 'A',
      cityId: 'city-kanpur',
    })),
  };
  const records = { createDraft: jest.fn(async () => undefined) };
  const storage = { get: jest.fn(async () => Buffer.from('png')) };
  const queue = { enqueue: jest.fn(async () => 'job-1') };
  const events = { emit: jest.fn() };
  const extractService = new ExtractService(
    intakeRepo as unknown as IntakeItemRepository,
    documents as unknown as DocumentRepository,
    sources as unknown as SourceRepository,
    records as unknown as RecordRepository,
    storage as unknown as StorageService,
    ai,
    config,
    events as never,
  );
  const extractJob = new ExtractJob(extractService);
  const triage = new TriageService(
    intakeRepo as unknown as IntakeItemRepository,
    documents as unknown as DocumentRepository,
    sources as unknown as SourceRepository,
    storage as unknown as StorageService,
    ai,
    queue as unknown as QueueService,
    extractJob,
    config,
    events as never,
  );
  const rescue = new RescueService(
    intakeRepo as unknown as IntakeItemRepository,
    queue as unknown as QueueService,
    extractJob,
  );
  return {
    client,
    intakeRepo,
    documents,
    records,
    storage,
    queue,
    events,
    extractService,
    extractJob,
    triage,
    rescue,
  };
}
