import { EventEmitter2 } from '@nestjs/event-emitter';
import { RequestContextService } from '../../../core/context/request-context.service';
import type { Document, FetchRun, Source } from '../../../core/database/generated/client';
import { StorageService } from '../../../core/storage/storage.service';
import type { StorageDriver } from '../../../core/storage/storage.driver';
import type { Adapter, AdapterContext, FetchedDocument, ListedItem } from '../adapters/adapter';
import { AdapterRegistry } from '../adapters/adapter-registry';
import type { HttpResponse, PoliteHttpClient } from '../http/polite-http-client';
import type { DocumentRepository, NewDocument } from '../repositories/document.repository';
import type { FetchRunRepository, NewFetchRun } from '../repositories/fetch-run.repository';
import type { SourceRepository } from '../repositories/source.repository';
import { ArchiveService } from '../services/archive.service';
import { FetchService } from '../services/fetch.service';
import { FakeSourceRepository } from './fake-source.repository';

export class FakeDocumentRepository {
  rows: Document[] = [];

  async latestByOriginUrl(originUrl: string) {
    const found = this.rows.filter((r) => r.originUrl === originUrl);
    return found.sort((a, b) => b.fetchedAt.getTime() - a.fetchedAt.getTime())[0] ?? null;
  }

  async createIfNew(data: NewDocument) {
    if (this.rows.some((r) => r.originUrl === data.originUrl && r.sha256 === data.sha256)) {
      return false;
    }
    this.rows.push({
      ...data,
      listingExtra: (data.listingExtra as Document['listingExtra']) ?? null,
      pageCount: null,
      pageImageKeys: [],
      containsPersonalData: false,
      createdAt: new Date(),
    });
    return true;
  }
}

export class FakeFetchRunRepository {
  rows: FetchRun[] = [];

  async create(data: NewFetchRun) {
    const row: FetchRun = { id: `run-${this.rows.length + 1}`, createdAt: new Date(), ...data };
    this.rows.push(row);
    return row;
  }
}

export class MemoryDriver implements StorageDriver {
  files = new Map<string, Buffer>();
  async put(key: string, body: Buffer) {
    this.files.set(key, body);
  }
  async get(key: string) {
    return this.files.get(key)!;
  }
  async exists(key: string) {
    return this.files.has(key);
  }
  async signedUrl(key: string) {
    return `memory://${key}`;
  }
}

export function sourceRow(overrides: Partial<Source> = {}): Source {
  return {
    id: 'src-1',
    key: 'district_office_notices',
    name: 'District office notices',
    cityId: 'city-1',
    stateCode: null,
    category: 'notices',
    tier: 'A',
    priority: 'daily',
    method: 'html_list',
    url: 'https://site.gov.in/notices',
    extraUrls: [],
    schedule: null,
    expectedMaxGapHours: null,
    needsJs: false,
    status: 'active',
    consecutiveFailures: 0,
    lastSuccessAt: null,
    lastNewItemAt: null,
    notes: null,
    createdAt: new Date(0),
    updatedAt: new Date(0),
    createdBy: null,
    updatedBy: null,
    deletedAt: null,
    ...overrides,
  };
}

/** An adapter that lists what the test says and fetches from a map of bodies or errors. */
export class ScriptedAdapter implements Adapter {
  items: ListedItem[] = [];
  listError: unknown;
  bodies = new Map<string, FetchedDocument | Error>();
  fetched: string[] = [];
  contexts: AdapterContext[] = [];

  constructor(readonly key = 'district_office_notices') {}

  async listItems(context: AdapterContext): Promise<ListedItem[]> {
    this.contexts.push(context);
    if (this.listError) throw this.listError;
    return this.items;
  }

  async fetchItem(context: AdapterContext, item: ListedItem): Promise<FetchedDocument> {
    this.contexts.push(context);
    this.fetched.push(item.url);
    const body = this.bodies.get(item.url);
    if (!body) throw new Error(`no body scripted for ${item.url}`);
    if (body instanceof Error) throw body;
    return body;
  }
}

export interface Harness {
  service: FetchService;
  sources: FakeSourceRepository;
  documents: FakeDocumentRepository;
  runs: FakeFetchRunRepository;
  storage: MemoryDriver;
  adapter: ScriptedAdapter;
  events: { name: string }[];
  clock: { now: Date };
  /** What the polite client answers when an adapter calls it. */
  net: { reply: HttpResponse | Error };
  context: RequestContextService;
}

/** The fetch service on in-memory repositories, storage and events. No network, no database. */
export function harness(source: Source = sourceRow()): Harness {
  const sources = new FakeSourceRepository();
  sources.rows.push(source);
  const documents = new FakeDocumentRepository();
  const runs = new FakeFetchRunRepository();
  const storage = new MemoryDriver();
  const adapter = new ScriptedAdapter(source.key);
  const emitter = new EventEmitter2({ wildcard: true });
  const events: { name: string }[] = [];
  emitter.onAny((_name, event: { name: string }) => events.push(event));
  const clock = { now: new Date('2026-12-17T06:30:00Z') };
  const context = new RequestContextService();

  const archive = new ArchiveService(
    documents as unknown as DocumentRepository,
    new StorageService(storage),
    emitter,
  );
  const net: Harness['net'] = { reply: new Error('no network in tests') };
  const http = {
    get: async (): Promise<HttpResponse> => {
      if (net.reply instanceof Error) throw net.reply;
      return net.reply;
    },
  };
  class TestFetchService extends FetchService {
    protected override now(): Date {
      return new Date(clock.now);
    }
  }
  const service = new TestFetchService(
    sources as unknown as SourceRepository,
    documents as unknown as DocumentRepository,
    runs as unknown as FetchRunRepository,
    new AdapterRegistry([adapter]),
    archive,
    http as unknown as PoliteHttpClient,
    emitter,
    context,
  );
  return { service, sources, documents, runs, storage, adapter, events, clock, net, context };
}
