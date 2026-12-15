import { existsSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { readYamlConfig } from '../../../core/config/yaml-config';
import { toNfc } from '../../../shared/utils/hindi';
import {
  AdapterSourceConfigDto,
  ManualFrequency,
  ManualSourceConfigDto,
  SourceMethodName,
  SourcePriorityName,
  SourcesFileDto,
  SourceTierName,
} from '../dto/source-config.dto';

/**
 * What the config decides about a source row. Everything else on the row (status, counters, last
 * success) belongs to the running system and is never touched by the sync.
 */
export interface SourceValues {
  key: string;
  name: string;
  /** City slug, or null for a state or national source. The service turns it into an id. */
  citySlug: string | null;
  stateCode: string | null;
  category: string;
  tier: SourceTierName;
  priority: SourcePriorityName;
  method: SourceMethodName;
  url: string | null;
  extraUrls: string[];
  schedule: string | null;
  expectedMaxGapHours: number | null;
  needsJs: boolean;
  notes: string | null;
}

const MANUAL_PRIORITY: Record<ManualFrequency, SourcePriorityName> = {
  daily: 'daily',
  weekly: 'weekly',
  monthly: 'event_driven',
  on_change: 'event_driven',
};

function fromAdapter(entry: AdapterSourceConfigDto, citySlug: string | null): SourceValues {
  return {
    key: entry.key,
    name: toNfc(entry.name),
    citySlug,
    stateCode: entry.stateCode ?? null,
    category: entry.category,
    tier: entry.tier,
    priority: entry.priority,
    method: entry.method,
    url: entry.url,
    extraUrls: entry.extraUrls ?? [],
    schedule: entry.schedule,
    expectedMaxGapHours: entry.expectedMaxGapHours,
    needsJs: entry.needsJs ?? entry.method === 'html_js',
    notes: entry.notes ? toNfc(entry.notes) : null,
  };
}

function fromManual(entry: ManualSourceConfigDto, citySlug: string | null): SourceValues {
  const notes = [entry.reason, `Checked by hand: ${entry.frequency.replace('_', ' ')}`]
    .filter(Boolean)
    .join('. ');
  return {
    key: entry.key,
    name: toNfc(entry.name),
    citySlug,
    stateCode: entry.stateCode ?? null,
    category: entry.category,
    tier: entry.tier,
    priority: MANUAL_PRIORITY[entry.frequency],
    method: entry.category === 'offline' ? 'offline' : 'manual',
    url: entry.url ?? null,
    extraUrls: [],
    schedule: null,
    expectedMaxGapHours: null,
    needsJs: false,
    notes: toNfc(notes),
  };
}

function readSourcesFile(path: string, citySlug: string | null): SourceValues[] {
  const file = readYamlConfig(path, SourcesFileDto);
  if ((file.city ?? null) !== citySlug) {
    throw new Error(
      `Invalid config file ${path}: ` +
        (citySlug ? `city must be "${citySlug}"` : 'the shared file must not name a city'),
    );
  }
  return [
    ...file.adapters.map((entry) => fromAdapter(entry, citySlug)),
    ...file.manual.map((entry) => fromManual(entry, citySlug)),
  ];
}

/**
 * Every source in `config/shared/sources.yaml` and `config/cities/<slug>/sources.yaml` (ADR-0009).
 * A city folder without a sources file has no sources. A key used twice is an error.
 */
export function loadSourceConfigs(configDir: string): SourceValues[] {
  const sources = readSourcesFile(join(configDir, 'shared', 'sources.yaml'), null);
  const citiesDir = join(configDir, 'cities');
  const folders = readdirSync(citiesDir, { withFileTypes: true })
    .filter((entry) => entry.isDirectory())
    .map((entry) => entry.name)
    .sort();
  for (const folder of folders) {
    const file = join(citiesDir, folder, 'sources.yaml');
    if (existsSync(file)) sources.push(...readSourcesFile(file, folder));
  }
  const seen = new Set<string>();
  for (const { key } of sources) {
    if (seen.has(key)) throw new Error(`Invalid source config: key "${key}" is used twice`);
    seen.add(key);
  }
  return sources;
}
