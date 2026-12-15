import { RequestContextService } from '../context/request-context.service';
import { AppException } from '../exceptions/app.exception';
import { BaseRepository, ModelDelegate } from './base.repository';

interface Thing {
  id: string;
  city: string;
  deletedAt: Date | null;
  updatedBy: string | null;
}

type Where = { AND?: Where[]; id?: string; city?: string; deletedAt?: Date | null };

/** An in-memory model that understands the few query shapes the repository sends. */
class FakeModel implements ModelDelegate<Thing> {
  rows: Thing[] = ['a', 'b', 'c'].map((id) => ({
    id,
    city: id === 'c' ? 'lucknow' : 'kanpur',
    deletedAt: id === 'b' ? new Date() : null,
    updatedBy: null,
  }));

  private matches(row: Thing, where: Where): boolean {
    const { AND = [], ...fields } = where;
    return (
      AND.every((part) => this.matches(row, part)) &&
      Object.entries(fields).every(([key, value]) => row[key as keyof Thing] === value)
    );
  }
  private filter(where: object = {}) {
    return this.rows.filter((row) => this.matches(row, where as Where));
  }
  async findFirst(args: { where: object }) {
    return this.filter(args.where)[0] ?? null;
  }
  async findMany(args: { where: object; skip: number; take: number }) {
    return this.filter(args.where).slice(args.skip, args.skip + args.take);
  }
  async count(args: { where: object }) {
    return this.filter(args.where).length;
  }
  async updateMany(args: { where: object; data: object }) {
    const rows = this.filter(args.where);
    rows.forEach((row) => Object.assign(row, args.data));
    return { count: rows.length };
  }
}

const context = new RequestContextService();

class ThingRepository extends BaseRepository<Thing> {
  constructor(readonly model: FakeModel) {
    super(model, 'Thing', context);
  }
}

describe('BaseRepository', () => {
  let repository: ThingRepository;
  beforeEach(() => (repository = new ThingRepository(new FakeModel())));

  it('finds a live row and hides a soft-deleted one', async () => {
    expect((await repository.findById('a'))?.id).toBe('a');
    expect(await repository.findById('b')).toBeNull();
  });

  it('throws NOT_FOUND for a missing or soft-deleted row', async () => {
    for (const id of ['b', 'zz']) {
      await expect(repository.findByIdOrThrow(id)).rejects.toMatchObject({
        code: 'NOT_FOUND',
        status: 404,
      });
    }
    await expect(repository.findByIdOrThrow('b')).rejects.toThrow(AppException);
  });

  it.each([undefined, '', null])('refuses the id %p instead of matching any row', async (id) => {
    const bad = id as unknown as string;
    await expect(repository.findById(bad)).rejects.toMatchObject({ code: 'NOT_FOUND' });
    await expect(repository.softDelete(bad)).rejects.toMatchObject({ code: 'NOT_FOUND' });
    expect(repository.model.rows.filter((row) => row.deletedAt === null)).toHaveLength(2);
  });

  it('truncates a fractional page and limit to whole numbers', async () => {
    expect(await repository.findMany({ page: 2.7, limit: 1.9 })).toMatchObject({
      page: 2,
      limit: 1,
      items: [expect.objectContaining({ id: 'c' })],
    });
    expect(await repository.findMany({ page: Infinity, limit: NaN })).toMatchObject({
      page: 1,
      limit: 20,
    });
    expect(await repository.findMany({ page: 0.4, limit: 0.5 })).toMatchObject({
      page: 1,
      limit: 20,
    });
  });

  it('paginates live rows only', async () => {
    expect(await repository.findMany({ page: 2, limit: 1 })).toEqual({
      items: [expect.objectContaining({ id: 'c' })],
      total: 2,
      page: 2,
      limit: 1,
    });
  });

  it('applies the filter and does not let it bring back deleted rows', async () => {
    const result = await repository.findMany({ where: { city: 'kanpur' } });
    expect(result.items.map((thing) => thing.id)).toEqual(['a']);
    const sneaky = await repository.findMany({
      where: { deletedAt: repository.model.rows[1]!.deletedAt },
    });
    expect(sneaky.total).toBe(0);
  });

  it.each([
    [
      { page: 0, limit: 0 },
      { page: 1, limit: 20 },
    ],
    [
      { page: -3, limit: 500 },
      { page: 1, limit: 100 },
    ],
    [{}, { page: 1, limit: 20 }],
  ])('keeps paging %o within bounds', async (asked, used) => {
    expect(await repository.findMany(asked)).toMatchObject(used);
  });

  it('soft-deletes: the row stays, records who did it, and is no longer found', async () => {
    await context.run({ userId: 'editor-1' }, () => repository.softDelete('a'));
    expect(repository.model.rows[0]).toMatchObject({
      deletedAt: expect.any(Date),
      updatedBy: 'editor-1',
    });
    expect(await repository.findById('a')).toBeNull();
  });

  it('refuses to soft-delete a row twice', async () => {
    await expect(repository.softDelete('b')).rejects.toMatchObject({ code: 'NOT_FOUND' });
  });
});
