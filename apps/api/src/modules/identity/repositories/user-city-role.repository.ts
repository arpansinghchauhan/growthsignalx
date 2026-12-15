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
   * Makes the user's assignments exactly `cityIds`, all or nothing. An assignment that is dropped is
   * soft-deleted; one that comes back is revived, because (userId, cityId) is unique.
   */
  async replaceForUser(userId: string, cityIds: string[]): Promise<void> {
    const actor = this.context.get()?.userId ?? null;
    await this.prisma.$transaction([
      this.prisma.userCityRole.updateMany({
        where: { userId, deletedAt: null, cityId: { notIn: cityIds } },
        data: { deletedAt: new Date(), updatedBy: actor },
      }),
      ...cityIds.map((cityId) =>
        this.prisma.userCityRole.upsert({
          where: { userId_cityId: { userId, cityId } },
          create: { userId, cityId, createdBy: actor, updatedBy: actor },
          update: { deletedAt: null, updatedBy: actor },
        }),
      ),
    ]);
  }
}
