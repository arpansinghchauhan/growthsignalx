import { readdirSync } from 'node:fs';
import { join } from 'node:path';
import { readYamlConfig } from '../../../core/config/yaml-config';
import { toNfc } from '../../../shared/utils/hindi';
import { EditionConfigDto, EditionStatusName, Language } from '../dto/edition-config.dto';

/** What the config decides about an edition row. */
export interface EditionValues {
  slug: string;
  name: string;
  nameLatin: string;
  domains: string[];
  defaultLanguage: Language;
  languages: Language[];
  theme: string;
  tagline: string;
  footerLine: string;
  parentLine: string;
  voice: string;
  contentTypeWeights: Record<string, number>;
  bannedWords: string[];
  status: EditionStatusName;
}

export interface EditionConfigs {
  editions: EditionValues[];
  /** Slug of the file marked `isDefault`. */
  defaultSlug: string;
}

/** Every config/editions/*.yaml (ADR-0010), checked together: no shared domain, one default. */
export function loadEditionConfigs(configDir: string): EditionConfigs {
  const dir = join(configDir, 'editions');
  const owners = new Map<string, string>();
  const defaults: string[] = [];
  const files = readdirSync(dir);
  const misnamed = files.filter((name) => name.endsWith('.yml'));
  if (misnamed.length) {
    throw new Error(`Edition files must end in .yaml, found: ${misnamed.join(', ')} in ${dir}`);
  }
  const editions = files
    .filter((name) => name.endsWith('.yaml'))
    .sort()
    .map((name): EditionValues => {
      const file = join(dir, name);
      const config = readYamlConfig(file, EditionConfigDto);
      const fail = (problem: string) => new Error(`Invalid config file ${file}: ${problem}`);
      if (`${config.slug}.yaml` !== name) throw fail('slug must be the file name');
      if (!config.languages.includes(config.defaultLanguage)) {
        throw fail('defaultLanguage must be one of languages');
      }
      for (const domain of config.domains) {
        const owner = owners.get(domain);
        if (owner) throw fail(`domain ${domain} already belongs to ${owner}`);
        owners.set(domain, config.slug);
      }
      if (config.isDefault) defaults.push(config.slug);
      return {
        slug: config.slug,
        name: toNfc(config.name),
        nameLatin: config.nameLatin,
        domains: config.domains,
        defaultLanguage: config.defaultLanguage,
        languages: config.languages,
        theme: config.theme,
        tagline: toNfc(config.tagline),
        footerLine: toNfc(config.footerLine),
        parentLine: toNfc(config.parentLine),
        voice: toNfc(config.voice.trim()),
        contentTypeWeights: { ...config.contentTypeWeights },
        bannedWords: config.bannedWords.map(toNfc),
        status: config.status,
      };
    });
  if (defaults.length !== 1) {
    throw new Error(`Exactly one edition in ${dir} must set isDefault (found ${defaults.length})`);
  }
  return { editions, defaultSlug: defaults[0]! };
}
