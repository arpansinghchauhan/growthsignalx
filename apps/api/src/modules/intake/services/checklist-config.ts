import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { plainToInstance } from 'class-transformer';
import { validateSync } from 'class-validator';
import { parse } from 'yaml';
import { toNfc } from '../../../shared/utils/hindi';
import { ChecklistConfigDto } from '../dto/checklist-config.dto';

export interface ChecklistValues {
  citySlug: string;
  key: string;
  labelHi: string;
  labelEn: string;
  url: string | null;
  sourceKey: string | null;
  frequency: 'daily' | 'weekly';
  sortOrder: number;
}

/**
 * The checklist of every city folder that has one. The file is a plain list, so it is validated here
 * line by line. A `url` that is not a web address (a handle still to be confirmed) is left empty.
 */
export function loadChecklistConfigs(configDir: string): ChecklistValues[] {
  const citiesDir = join(configDir, 'cities');
  const all: ChecklistValues[] = [];
  for (const entry of readdirSync(citiesDir, { withFileTypes: true })) {
    const file = join(citiesDir, entry.name, 'checklist.yaml');
    if (!entry.isDirectory() || !existsSync(file)) continue;
    const lines = parse(readFileSync(file, 'utf8')) as unknown;
    if (!Array.isArray(lines)) throw new Error(`Invalid config file ${file}: expected a list`);
    const keys = new Set<string>();
    lines.forEach((line: unknown, index) => {
      const dto = plainToInstance(ChecklistConfigDto, line);
      const errors = validateSync(dto, { whitelist: true, forbidNonWhitelisted: true });
      if (errors.length > 0 || keys.has(dto.key)) {
        throw new Error(`Invalid config file ${file}: line ${index + 1}`);
      }
      keys.add(dto.key);
      all.push({
        citySlug: entry.name,
        key: dto.key,
        labelHi: toNfc(dto.labelHi),
        labelEn: dto.labelEn,
        url: /^https?:\/\//.test(dto.url ?? '') ? dto.url! : null,
        sourceKey: dto.sourceKey ?? null,
        frequency: dto.frequency,
        sortOrder: index,
      });
    });
  }
  return all;
}
