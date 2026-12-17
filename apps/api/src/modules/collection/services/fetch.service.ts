import { Injectable, Logger } from '@nestjs/common';
import { EventEmitter2 } from '@nestjs/event-emitter';
import { RequestContextService } from '../../../core/context/request-context.service';
import type { Source } from '../../../core/database/generated/client';
import { AdapterRegistry } from '../adapters/adapter-registry';
import type { Adapter, AdapterContext, FetchedDocument, ListedItem } from '../adapters/adapter';
import { FetchRunFailedEvent, SourceUnavailableEvent } from '../events/collection-events';
import { FetchError } from '../http/fetch-error';
import { PoliteHttpClient } from '../http/polite-http-client';
import { DocumentRepository } from '../repositories/document.repository';
import { FetchRunRepository } from '../repositories/fetch-run.repository';
import { SourceRepository } from '../repositories/source.repository';
import { ArchiveService, sha256Of } from './archive.service';

export interface FetchRequest {
  sourceKey: string;
  /** `scheduled` runs skip an unavailable source; a `manual` run tries it and may revive it. */
  trigger: 'scheduled' | 'manual';
}

/** A run fetches at most this many new items; the rest are picked up by the next run. */
export const MAX_NEW_ITEMS_PER_RUN = 150;
/** Consecutive failed runs after which a source is `unavailable` (Feature003 §5). */
export const FAILURES_BEFORE_UNAVAILABLE = 3;
const MAX_ERROR_LENGTH = 500;

export type RunResult =
  | { kind: 'skipped'; reason: string }
  | { kind: 'done'; itemsSeen: number; itemsNew: number; error: FetchError | null };

@Injectable()
export class FetchService {
  private readonly logger = new Logger(FetchService.name);

  constructor(
    private readonly sources: SourceRepository,
    private readonly documents: DocumentRepository,
    private readonly runs: FetchRunRepository,
    private readonly registry: AdapterRegistry,
    private readonly archive: ArchiveService,
    private readonly http: PoliteHttpClient,
    private readonly events: EventEmitter2,
    private readonly context: RequestContextService,
  ) {}

  protected now(): Date {
    return new Date();
  }

  /**
   * Lists a source, fetches what is new, archives it and records the run (Feature003 §5).
   * Collection problems are recorded on the FetchRun, never thrown: only a failure of our own
   * database or storage makes the job fail and retry.
   */
  async run(request: FetchRequest): Promise<RunResult> {
    const source = await this.sources.findByKey(request.sourceKey);
    const adapter = source ? this.registry.get(source.key) : undefined;
    const skip = this.skipReason(request, source, adapter);
    if (skip || !source || !adapter) {
      this.logger.warn({ message: 'fetch skipped', sourceKey: request.sourceKey, reason: skip });
      return { kind: 'skipped', reason: skip ?? 'unknown' };
    }

    const startedAt = this.now();
    let httpStatus: number | null = null;
    const context: AdapterContext = {
      source: {
        key: source.key,
        url: source.url,
        extraUrls: source.extraUrls,
        cityId: source.cityId,
      },
      http: {
        get: async (url) => {
          try {
            const response = await this.http.get(url, { render: source.needsJs });
            httpStatus = response.status;
            return response;
          } catch (error) {
            if (error instanceof FetchError && error.httpStatus) httpStatus = error.httpStatus;
            throw error;
          }
        },
      },
      isKnown: async (url) => (await this.documents.latestByOriginUrl(url)) !== null,
    };

    const outcome = await this.collect(source, adapter, context, startedAt);
    const finishedAt = this.now();
    const error = outcome.error;
    const run = await this.runs.create({
      sourceId: source.id,
      startedAt,
      finishedAt,
      httpStatus,
      itemsSeen: outcome.itemsSeen,
      itemsNew: outcome.itemsNew,
      errorKind: error?.kind ?? null,
      error: error ? error.message.slice(0, MAX_ERROR_LENGTH) : null,
      jobId: this.context.get()?.requestId ?? 'unknown',
    });

    const failures = source.consecutiveFailures + 1;
    const markUnavailable =
      error !== null && (error.stopsRun || failures >= FAILURES_BEFORE_UNAVAILABLE);
    await this.sources.recordRun({
      sourceId: source.id,
      at: finishedAt,
      succeeded: error === null,
      newItems: outcome.itemsNew,
      markUnavailable,
      reactivate: error === null && source.status === 'unavailable',
    });

    if (error) {
      const failed = new FetchRunFailedEvent(source.id, run.id, error.kind);
      this.events.emit(failed.name, failed);
      this.logger.warn({ message: 'fetch run failed', sourceKey: source.key, kind: error.kind });
      if (markUnavailable && source.status !== 'unavailable') {
        const unavailable = new SourceUnavailableEvent(source.id, error.kind);
        this.events.emit(unavailable.name, unavailable);
      }
    }
    return { kind: 'done', ...outcome };
  }

  private skipReason(
    request: FetchRequest,
    source: Source | null,
    adapter: Adapter | undefined,
  ): string | null {
    if (!source) return 'no such source';
    if (source.method === 'manual' || source.method === 'offline') return 'manual source';
    if (source.status === 'paused') return 'paused';
    if (source.status === 'unavailable' && request.trigger === 'scheduled') return 'unavailable';
    if (!adapter) {
      this.logger.error({ message: 'no adapter registered for source', sourceKey: source.key });
      return 'no adapter';
    }
    return null;
  }

  private async collect(
    source: Source,
    adapter: Adapter,
    context: AdapterContext,
    startedAt: Date,
  ): Promise<{ itemsSeen: number; itemsNew: number; error: FetchError | null }> {
    let items: ListedItem[];
    try {
      items = await adapter.listItems(context);
    } catch (error) {
      return { itemsSeen: 0, itemsNew: 0, error: this.asFetchError(error) };
    }

    let itemsNew = 0;
    let attempted = 0;
    let fetchedCount = 0;
    let firstError: FetchError | null = null;
    for (const item of items) {
      if (attempted >= MAX_NEW_ITEMS_PER_RUN) break;
      // Our own database and storage errors are not caught here: they fail the job, which retries.
      const latest = await this.documents.latestByOriginUrl(item.url);
      if (latest && !item.refetch) continue;
      attempted++;
      let fetched: FetchedDocument;
      try {
        fetched = await adapter.fetchItem(context, item);
      } catch (error) {
        const failure = this.asFetchError(error);
        // Captcha, login, robots and TLS stop the run: asking again would be asking for trouble.
        if (failure.stopsRun) return { itemsSeen: items.length, itemsNew, error: failure };
        firstError ??= failure;
        this.logger.warn({ message: 'item failed', sourceKey: source.key, kind: failure.kind });
        continue;
      }
      fetchedCount++;
      if (latest && latest.sha256 === sha256Of(fetched.body)) continue;
      if (await this.archive.archive(source, item, fetched, startedAt)) itemsNew++;
    }
    // A run fails only when it tried to fetch and nothing came back; one bad item does not fail it.
    const error = fetchedCount === 0 ? firstError : null;
    return { itemsSeen: items.length, itemsNew, error };
  }

  private asFetchError(error: unknown): FetchError {
    if (error instanceof FetchError) return error;
    // A parser that cannot read its page: record it, do not retry the job.
    const message = error instanceof Error ? error.message : String(error);
    return new FetchError('parse', message.slice(0, MAX_ERROR_LENGTH));
  }
}
