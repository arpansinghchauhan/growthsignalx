import { Injectable } from '@nestjs/common';
import { RequestContextService } from '../../../core/context/request-context.service';
import { PrismaService } from '../../../core/database/prisma.service';

@Injectable()
export class UserCityRoleRepository {
  constructor(
    private readonly prisma: PrismaService,
    private readonly context: RequestContextService,
  ) {}

  /** The cities the user is assigned to now. */
  async activeCityIds(userId: string): Promise<string[]> {
    const rows = await this.prisma.userCityRole.findMany({
      where: { userId, deletedAt: null },
      select: { cityId: true },
    });
    return rows.map((row) => row.cityId);
  }

  /**
   * Makes the user's assignments exactly `cityIds`, all or nothing, and returns the city ids assigned
   * just before (read in the same transaction). An assignment that is dropped is soft-deleted; one that
   * comes back is revived, because (userId, cityId) is unique.
   */
  async replaceForUser(userId: string, cityIds: string[]): Promise<string[]> {
    const actor = this.context.get()?.userId ?? null;
    return this.prisma.$transaction(async (tx) => {
      const previous = await tx.userCityRole.findMany({
        where: { userId, deletedAt: null },
        select: { cityId: true },
      });
      await tx.userCityRole.updateMany({
        where: { userId, deletedAt: null, cityId: { notIn: cityIds } },
        data: { deletedAt: new Date(), updatedBy: actor },
      });
      for (const cityId of cityIds) {
        await tx.userCityRole.upsert({
          where: { userId_cityId: { userId, cityId } },
          create: { userId, cityId, createdBy: actor, updatedBy: actor },
          update: { deletedAt: null, updatedBy: actor },
        });
      }
      return previous.map((row) => row.cityId);
    });
  }
}
