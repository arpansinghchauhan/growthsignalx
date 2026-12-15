import { Inject, Injectable, Logger, OnApplicationBootstrap } from '@nestjs/common';
import { AppConfig } from '../../../core/config/app-config';
import { APP_CONFIG } from '../../../core/config/config.module';
import { matchesConfig } from '../../../shared/utils/config-sync';
import { CityDto } from '../dto/city.dto';
import { CityRepository, CitySyncPlan } from '../repositories/city.repository';
import { loadCityConfigs } from './city-config';

@Injectable()
export class CitiesService implements OnApplicationBootstrap {
  private readonly logger = new Logger(CitiesService.name);

  constructor(
    private readonly repository: CityRepository,
    @Inject(APP_CONFIG) private readonly config: AppConfig,
  ) {}

  async onApplicationBootstrap(): Promise<void> {
    await this.syncFromConfig();
  }

  /**
   * Makes the City table match config/cities. All files are read before anything is written, so one
   * bad file changes nothing. A city whose folder is gone is soft-deleted, never dropped.
   */
  async syncFromConfig(): Promise<void> {
    const wanted = loadCityConfigs(this.config.configDir);
    const rows = await this.repository.findAllForSync();
    const bySlug = new Map(rows.map((row) => [row.slug, row]));
    const slugs = new Set(wanted.map((city) => city.slug));

    const plan: CitySyncPlan = { create: [], update: [], remove: [] };
    for (const city of wanted) {
      const row = bySlug.get(city.slug);
      if (!row) plan.create.push(city);
      else if (row.deletedAt || !matchesConfig(row, city)) plan.update.push(city);
    }
    plan.remove = rows.filter((row) => !row.deletedAt && !slugs.has(row.slug)).map((r) => r.slug);

    if (plan.create.length || plan.update.length || plan.remove.length) {
      await this.repository.applySync(plan);
    }
    if (plan.remove.length) {
      this.logger.warn(`Cities without a config folder were removed: ${plan.remove.join(', ')}`);
    }
    this.logger.log(
      `Cities synced: ${wanted.length} in config, ${plan.create.length} added, ` +
        `${plan.update.length} updated, ${plan.remove.length} removed`,
    );
  }

  /** Every city, live and coming soon. */
  async list(): Promise<CityDto[]> {
    const rows = await this.repository.findAllOrdered();
    return rows.map((city) => ({
      slug: city.slug,
      nameHi: city.nameHi,
      nameEn: city.nameEn,
      stateCode: city.stateCode,
      centre: { lat: city.centreLat, lng: city.centreLng },
      status: city.status,
      promiseLineHi: city.promiseLineHi,
    }));
  }

  /** Ids for the given slugs; a slug that is not a live city is left out, so callers compare lengths. */
  async idsBySlugs(slugs: string[]): Promise<Map<string, string>> {
    const rows = await this.repository.findBySlugs(slugs);
    return new Map(rows.map((city) => [city.slug, city.id]));
  }

  /** Slugs for the given ids; an id that is not a live city is left out. */
  async slugsByIds(ids: string[]): Promise<Map<string, string>> {
    const rows = await this.repository.findByIds(ids);
    return new Map(rows.map((city) => [city.id, city.slug]));
  }
}
