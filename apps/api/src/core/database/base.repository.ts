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

const isId = (id: unknown): id is string => typeof id === 'string' && id !== '';

/** Finders for a soft-deletable model. None of them returns a row with deletedAt set. */
export abstract class BaseRepository<T> {
  constructor(
    protected readonly delegate: ModelDelegate<T>,
    private readonly modelName: string,
    private readonly requestContext: RequestContextService,
  ) {}

  async findById(id: string): Promise<T | null> {
    // Prisma drops an undefined filter, which would match any row.
    if (!isId(id)) throw this.notFound(id);
    return this.delegate.findFirst({ where: { id, deletedAt: null } });
  }

  async findByIdOrThrow(id: string): Promise<T> {
    const row = await this.findById(id);
    if (row === null) throw this.notFound(id);
    return row;
  }

  async findMany(query: PageQuery = {}): Promise<Page<T>> {
    // Whole numbers only: a fractional skip would be a database error.
    const whole = (value: number | undefined) =>
      Number.isFinite(value) ? Math.trunc(value as number) : 0;
    const page = Math.max(1, whole(query.page) || 1);
    const limit = Math.min(MAX_LIMIT, Math.max(0, whole(query.limit)) || DEFAULT_LIMIT);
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
    // Without this guard an undefined id would soft-delete every live row.
    if (!isId(id)) throw this.notFound(id);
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
