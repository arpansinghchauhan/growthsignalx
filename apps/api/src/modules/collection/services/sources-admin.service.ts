import { Inject, Injectable } from '@nestjs/common';
import type { AuthUser } from '../../../core/auth/auth-user';
import { CITY_ACCESS, CityAccess } from '../../../core/auth/city-scope';
import type { Source } from '../../../core/database/generated/client';
import { AppException } from '../../../core/exceptions/app.exception';
import { QueueService } from '../../../core/queue/queue.service';
import { AuditService } from '../../audit/services/audit.service';
import {
  FetchRunPageDto,
  ListSourcesQueryDto,
  PageQueryDto,
  RunSourceResultDto,
  SourceDto,
  SourcePageDto,
  toFetchRunDto,
  toSourceDto,
  UpdateSourceDto,
} from '../dto/source-admin.dto';
import { FetchJobProducer, fetchSlot } from '../jobs/fetch.job';
import { FetchRunRepository } from '../repositories/fetch-run.repository';
import { SourceRepository } from '../repositories/source.repository';

const notFound = (key: string) =>
  new AppException('SOURCE_NOT_FOUND', 'Source not found', 404, { key });

/** The admin view of the source registry (Feature003 §8). Every call is limited to the caller's cities. */
@Injectable()
export class SourcesAdminService {
  constructor(
    private readonly sources: SourceRepository,
    private readonly runs: FetchRunRepository,
    private readonly queue: QueueService,
    private readonly producer: FetchJobProducer,
    private readonly audit: AuditService,
    @Inject(CITY_ACCESS) private readonly access: CityAccess,
  ) {}

  async list(user: AuthUser, query: ListSourcesQueryDto): Promise<SourcePageDto> {
    const page = await this.sources.listForAdmin({
      cityIds: await this.access.visibleCityIds(user),
      cityId: query.city,
      status: query.status,
      page: query.page,
      limit: query.limit,
    });
    return { ...page, items: page.items.map(toSourceDto) };
  }

  async get(user: AuthUser, key: string): Promise<SourceDto> {
    return toSourceDto(await this.visible(user, key));
  }

  async update(user: AuthUser, key: string, dto: UpdateSourceDto): Promise<SourceDto> {
    const source = await this.visible(user, key);
    const before = toSourceDto(source);
    if (dto.status === undefined && dto.notes === undefined) return before;
    const updated = await this.sources.updateByAdmin(
      source.id,
      { status: dto.status, notes: dto.notes },
      user.id,
    );
    const after = toSourceDto(updated);
    this.audit.capture({ entityType: 'Source', entityId: source.id, before, after });
    return after;
  }

  /** Queues a fetch now. Scheduled runs of the same hour are a different job and do not swallow it. */
  async run(user: AuthUser, key: string): Promise<RunSourceResultDto> {
    const source = await this.visible(user, key);
    if (source.method === 'manual' || source.method === 'offline') {
      throw new AppException(
        'SOURCE_MANUAL_ONLY',
        'This source is checked by hand and has no fetcher',
        409,
        { key },
      );
    }
    if (source.status === 'paused') {
      throw new AppException('SOURCE_PAUSED', 'Resume the source before running it', 409, { key });
    }
    if (source.status === 'unavailable') {
      const last = await this.runs.latestForSource(source.id);
      if (last?.errorKind === 'tls') {
        // Verification is never switched off (ADR-0004): the site's certificate must be fixed, then an admin resumes.
        throw new AppException(
          'SOURCE_UNAVAILABLE_TLS',
          'The source failed TLS verification; an admin must resume it once its certificate is fixed',
          409,
          { key },
        );
      }
    }
    const id = await this.queue.enqueue(this.producer, {
      sourceKey: source.key,
      slot: fetchSlot(new Date()),
      trigger: 'manual',
    });
    this.audit.capture({
      entityType: 'Source',
      entityId: source.id,
      after: { key: source.key, queued: id !== null },
    });
    return { key: source.key, queued: id !== null };
  }

  async listRuns(user: AuthUser, key: string, query: PageQueryDto): Promise<FetchRunPageDto> {
    const source = await this.visible(user, key);
    const page = await this.runs.pageForSource(source.id, query.page, query.limit);
    return { ...page, items: page.items.map(toFetchRunDto) };
  }

  private async visible(user: AuthUser, key: string): Promise<Source> {
    const source = await this.sources.findByKey(key);
    if (!source) throw notFound(key);
    // A source of a city the caller may not see is reported as unknown only for state/national checks;
    // CityAccess answers 403 CITY_FORBIDDEN, the same as every other city-scoped route.
    await this.access.assertAllowed(user, source.cityId);
    return source;
  }
}
