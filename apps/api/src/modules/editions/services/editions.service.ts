import { Inject, Injectable, Logger, OnApplicationBootstrap } from '@nestjs/common';
import { AppConfig } from '../../../core/config/app-config';
import { APP_CONFIG } from '../../../core/config/config.module';
import { matchesConfig } from '../../../shared/utils/config-sync';
import { EditionDto } from '../dto/edition.dto';
import { EditionRepository, EditionSyncPlan } from '../repositories/edition.repository';
import { EditionValues, loadEditionConfigs } from './edition-config';

/** `JaankarBano.com.:3000` → `jaankarbano.com`. */
export function normaliseHost(host: string): string {
  return host.trim().toLowerCase().replace(/:\d*$/, '').replace(/\.$/, '');
}

function toDto(edition: EditionValues): EditionDto {
  return {
    slug: edition.slug,
    name: edition.name,
    nameLatin: edition.nameLatin,
    domains: edition.domains,
    defaultLanguage: edition.defaultLanguage,
    languages: edition.languages,
    theme: edition.theme,
    tagline: edition.tagline,
    footerLine: edition.footerLine,
    parentLine: edition.parentLine,
    status: edition.status,
  };
}

/**
 * Editions change only with a deploy, so they are synced once at boot and then answered from
 * memory: every public request checks its edition.
 */
@Injectable()
export class EditionsService implements OnApplicationBootstrap {
  private readonly logger = new Logger(EditionsService.name);
  private readonly bySlug = new Map<string, EditionValues>();
  private readonly byDomain = new Map<string, EditionValues>();
  private fallback: EditionValues | undefined;

  constructor(
    private readonly repository: EditionRepository,
    @Inject(APP_CONFIG) private readonly config: AppConfig,
  ) {}

  async onApplicationBootstrap(): Promise<void> {
    await this.syncFromConfig();
  }

  async syncFromConfig(): Promise<void> {
    const { editions, defaultSlug } = loadEditionConfigs(this.config.configDir);
    const fallbackSlug = this.config.defaultEdition ?? defaultSlug;
    const fallback = editions.find((edition) => edition.slug === fallbackSlug);
    if (!fallback) throw new Error(`DEFAULT_EDITION "${fallbackSlug}" is not in config/editions`);

    const rows = new Map((await this.repository.findAll()).map((row) => [row.slug, row]));
    const plan: EditionSyncPlan = { create: [], update: [] };
    for (const edition of editions) {
      const row = rows.get(edition.slug);
      if (!row) plan.create.push(edition);
      else if (!matchesConfig(row, edition)) plan.update.push(edition);
      rows.delete(edition.slug);
    }
    if (plan.create.length || plan.update.length) await this.repository.applySync(plan);
    if (rows.size) {
      this.logger.warn(
        `Editions without a config file are ignored: ${[...rows.keys()].join(', ')}`,
      );
    }

    this.bySlug.clear();
    this.byDomain.clear();
    for (const edition of editions) {
      this.bySlug.set(edition.slug, edition);
      for (const domain of edition.domains) this.byDomain.set(domain, edition);
    }
    this.fallback = fallback;
    this.logger.log(
      `Editions synced: ${editions.length} in config, ${plan.create.length} added, ` +
        `${plan.update.length} updated`,
    );
  }

  /** The edition that claims the host; the default edition for any other host. */
  resolve(host: string): EditionDto {
    const edition = this.byDomain.get(normaliseHost(host)) ?? this.fallback;
    if (!edition) throw new Error('Editions are not synced yet');
    return toDto(edition);
  }

  exists(slug: string): boolean {
    return this.bySlug.has(slug);
  }
}
