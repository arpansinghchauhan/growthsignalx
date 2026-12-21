import { Injectable } from '@nestjs/common';
import { RequestContextService } from '../../../core/context/request-context.service';
import { BaseRepository } from '../../../core/database/base.repository';
import type { City } from '../../../core/database/generated/client';
import { PrismaService } from '../../../core/database/prisma.service';
import type { CityValues } from '../services/city-config';

export interface CitySyncPlan {
  create: CityValues[];
  /** Changed or returning cities; applying one also brings back a soft-deleted row. */
  update: CityValues[];
  /** Slugs that no longer have a config folder. */
  remove: string[];
}

@Injectable()
export class CityRepository extends BaseRepository<City> {
  constructor(
    private readonly prisma: PrismaService,
    context: RequestContextService,
  ) {
    super(prisma.city, 'City', context);
  }

  /** Live rows in the order the site lists them. */
  findAllOrdered(): Promise<City[]> {
    return this.prisma.city.findMany({
      where: { deletedAt: null },
      orderBy: [{ sortOrder: 'asc' }, { slug: 'asc' }],
    });
  }

  /** Live cities with these slugs; an unknown slug is simply absent. */
  findBySlugs(slugs: string[]): Promise<City[]> {
    return this.prisma.city.findMany({ where: { slug: { in: slugs }, deletedAt: null } });
  }

  /** Live cities with these ids. */
  findByIds(ids: string[]): Promise<City[]> {
    return this.prisma.city.findMany({ where: { id: { in: ids }, deletedAt: null } });
  }

  /** For the config sync only, which has to see soft-deleted rows to restore them. */
  findAllForSync(): Promise<City[]> {
    return this.prisma.city.findMany();
  }

  /** All or nothing. */
  async applySync({ create, update, remove }: CitySyncPlan): Promise<void> {
    await this.prisma.$transaction([
      this.prisma.city.createMany({ data: create, skipDuplicates: true }),
      ...update.map((city) =>
        this.prisma.city.update({ where: { slug: city.slug }, data: { ...city, deletedAt: null } }),
      ),
      this.prisma.city.updateMany({
        where: { slug: { in: remove } },
        data: { deletedAt: new Date() },
      }),
    ]);
  }
}
