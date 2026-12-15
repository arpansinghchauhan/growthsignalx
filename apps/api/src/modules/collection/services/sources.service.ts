import { Inject, Injectable, Logger, OnApplicationBootstrap } from '@nestjs/common';
import { AppConfig } from '../../../core/config/app-config';
import { APP_CONFIG } from '../../../core/config/config.module';
import { matchesConfig } from '../../../shared/utils/config-sync';
import { CitiesService } from '../../cities/services/cities.service';
import {
  SourceRepository,
  SourceRowValues,
  SourceSyncPlan,
} from '../repositories/source.repository';
import { loadSourceConfigs } from './source-config';

@Injectable()
export class SourcesService implements OnApplicationBootstrap {
  private readonly logger = new Logger(SourcesService.name);

  constructor(
    private readonly repository: SourceRepository,
    private readonly cities: CitiesService,
    @Inject(APP_CONFIG) private readonly config: AppConfig,
  ) {}

  async onApplicationBootstrap(): Promise<void> {
    await this.syncFromConfig();
  }

  /**
   * Makes the Source table match the sources.yaml files (Feature003 §4). All files are read before
   * anything is written. A changed field updates the row; a key that left the config is paused,
   * never deleted. Status is never taken from the config, so a manual pause survives a re-sync.
   */
  async syncFromConfig(): Promise<void> {
    const configured = loadSourceConfigs(this.config.configDir);
    const slugs = [...new Set(configured.flatMap((s) => (s.citySlug ? [s.citySlug] : [])))];
    const cityIds = await this.cities.idsBySlugs(slugs);
    const missing = slugs.filter((slug) => !cityIds.has(slug));
    if (missing.length > 0) {
      throw new Error(`Sources refer to cities that are not synced: ${missing.join(', ')}`);
    }

    const wanted: SourceRowValues[] = configured.map(({ citySlug, ...values }) => ({
      ...values,
      cityId: citySlug ? cityIds.get(citySlug)! : null,
    }));
    const rows = await this.repository.findAllForSync();
    const byKey = new Map(rows.map((row) => [row.key, row]));
    const keys = new Set(wanted.map((source) => source.key));

    const plan: SourceSyncPlan = { create: [], update: [], pause: [] };
    for (const source of wanted) {
      const row = byKey.get(source.key);
      if (!row) plan.create.push(source);
      else if (!matchesConfig(row, source)) plan.update.push(source);
    }
    plan.pause = rows.filter((r) => !keys.has(r.key) && r.status !== 'paused').map((r) => r.key);

    if (plan.create.length || plan.update.length || plan.pause.length) {
      await this.repository.applySync(plan);
    }
    if (plan.pause.length) {
      this.logger.warn(`Sources no longer in config were paused: ${plan.pause.join(', ')}`);
    }
    this.logger.log(
      `Sources synced: ${wanted.length} in config, ${plan.create.length} added, ` +
        `${plan.update.length} updated, ${plan.pause.length} paused`,
    );
  }
}
