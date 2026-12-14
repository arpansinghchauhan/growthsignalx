import { RequestContextService } from '../context/request-context.service';
import { AppException } from '../exceptions/app.exception';

/** The part of a Prisma model delegate the base repository uses. */
export interface ModelDelegate<T> {
  findFirst(args: { where: object }): PromiseLike<T | null>;
  findMany(args: { where: object; skip: number; take: number; orderBy?: object }): PromiseLike<T[]>;
  count(args: { where: object }): PromiseLike<number>;
  updateMany(args: { where: object; data: object }): PromiseLike<{ count: number }>;
}

export interface Page<T> {
  items: T[];
  total: number;
  page: number;
  limit: number;
}

export interface PageQuery {
  where?: object;
  orderBy?: object;
  page?: number;
  limit?: number;
}

const DEFAULT_LIMIT = 20;
const MAX_LIMIT = 100;

/** Finders for a soft-deletable model. None of them returns a row with deletedAt set. */
export abstract class BaseRepository<T> {
  constructor(
    protected readonly delegate: ModelDelegate<T>,
    private readonly modelName: string,
    private readonly requestContext: RequestContextService,
  ) {}

  async findById(id: string): Promise<T | null> {
    return this.delegate.findFirst({ where: { id, deletedAt: null } });
  }

  async findByIdOrThrow(id: string): Promise<T> {
    const row = await this.findById(id);
    if (row === null) throw this.notFound(id);
    return row;
  }

  async findMany(query: PageQuery = {}): Promise<Page<T>> {
    const page = Math.max(1, query.page || 1);
    const limit = Math.min(MAX_LIMIT, Math.max(0, query.limit || 0) || DEFAULT_LIMIT);
    // AND, so that a caller's filter cannot replace the deletedAt condition.
    const where = { AND: [query.where ?? {}, { deletedAt: null }] };
    const [items, total] = await Promise.all([
      this.delegate.findMany({
        where,
        orderBy: query.orderBy ?? { id: 'asc' },
        skip: (page - 1) * limit,
        take: limit,
      }),
      this.delegate.count({ where }),
    ]);
    return { items, total, page, limit };
  }

  async softDelete(id: string): Promise<void> {
    const { count } = await this.delegate.updateMany({
      where: { id, deletedAt: null },
      data: { deletedAt: new Date(), updatedBy: this.requestContext.get()?.userId ?? null },
    });
    if (count === 0) throw this.notFound(id);
  }

  private notFound(id: string): AppException {
    return new AppException('NOT_FOUND', `${this.modelName} not found`, 404, { id });
  }
}
