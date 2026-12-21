import type { Document, IntakeItem } from '../../../core/database/generated/client';
import type { AppConfig } from '../../../core/config/app-config';
import type { DocumentRepository } from '../../collection/repositories/document.repository';
import type { StorageService } from '../../../core/storage/storage.service';
import type { HtmlRenderer } from '../render/html-renderer';
import type { PdfRenderer } from '../render/pdf-renderer';
import type { IntakeItemRepository } from '../repositories/intake-item.repository';
import { RenderService } from '../services/render.service';

export const PNG = Buffer.from('png-bytes');

export function document(overrides: Partial<Document> = {}): Document {
  return {
    id: 'doc-1',
    sourceId: 'src-1',
    originUrl: 'https://example.test/notice.pdf',
    fetchedAt: new Date('2026-12-16T00:00:00Z'),
    sha256: 'abc',
    mimeType: 'application/pdf',
    storageKey: 'documents/x/2026/12/abc.pdf',
    sizeBytes: 10,
    titleRaw: null,
    listedDate: null,
    listingExtra: null,
    pageCount: null,
    pageImageKeys: [],
    containsPersonalData: false,
    createdAt: new Date('2026-12-16T00:00:00Z'),
    ...overrides,
  };
}

export function item(overrides: Partial<IntakeItem> = {}): IntakeItem {
  return {
    id: 'item-1',
    route: 'scraper',
    sourceId: 'src-1',
    documentId: 'doc-1',
    submittedBy: null,
    rawText: null,
    screenshotKey: null,
    status: 'new',
    triageLabel: null,
    triageReason: null,
    localRelevance: null,
    recordId: null,
    promptVersion: null,
    model: null,
    tokensIn: null,
    tokensOut: null,
    error: null,
    createdAt: new Date('2026-12-16T00:00:00Z'),
    updatedAt: new Date('2026-12-16T00:00:00Z'),
    createdBy: null,
    updatedBy: null,
    ...overrides,
  };
}

export function renderHarness(options: { item?: IntakeItem | null; document?: Document | null }) {
  const stored = new Map<string, Buffer>();
  const doc = options.document === undefined ? document() : options.document;
  const current = options.item === undefined ? item() : options.item;
  stored.set(doc?.storageKey ?? 'none', Buffer.from('original'));
  const pdf = {
    render: jest.fn<ReturnType<PdfRenderer['render']>, Parameters<PdfRenderer['render']>>(),
  };
  const html = {
    render: jest.fn<ReturnType<HtmlRenderer['render']>, Parameters<HtmlRenderer['render']>>(),
  };
  const intakeRepo = {
    findById: jest.fn(async () => current),
    update: jest.fn(async () => undefined),
  };
  const documents = {
    findById: jest.fn(async () => doc),
    setPages: jest.fn(async () => undefined),
  };
  const storage = {
    get: jest.fn(async (key: string) => {
      const body = stored.get(key);
      if (!body) throw new Error(`missing ${key}`);
      return body;
    }),
    put: jest.fn(async (key: string, body: Buffer) => void stored.set(key, body)),
    exists: jest.fn(async (key: string) => stored.has(key)),
  };
  const events = { emit: jest.fn() };
  const config = {
    processing: {
      renderDpi: 170,
      renderMaxPages: 30,
      modelTriage: 'm-triage',
      modelExtract: 'm-extract',
      draftEditions: [] as string[],
    },
  } as AppConfig;
  const service = new RenderService(
    intakeRepo as unknown as IntakeItemRepository,
    documents as unknown as DocumentRepository,
    storage as unknown as StorageService,
    pdf,
    html,
    config,
    events as never,
  );
  return { service, pdf, html, intakeRepo, documents, storage, events, stored };
}
