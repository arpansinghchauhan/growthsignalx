import { readdirSync } from 'node:fs';
import { join } from 'node:path';
import { readYamlConfig } from '../../../core/config/yaml-config';
import { toNfc } from '../../../shared/utils/hindi';
import { CityConfigDto, CityStatusName } from '../dto/city-config.dto';

/** What the config decides about a city row. */
export interface CityValues {
  slug: string;
  nameHi: string;
  nameEn: string;
  stateCode: string;
  centreLat: number;
  centreLng: number;
  status: CityStatusName;
  promiseLineHi: string;
  sortOrder: number;
}

/** One city per folder in config/cities (ADR-0009). A folder without a valid city.yaml is an error. */
export function loadCityConfigs(configDir: string): CityValues[] {
  const citiesDir = join(configDir, 'cities');
  const folders = readdirSync(citiesDir, { withFileTypes: true })
    .filter((entry) => entry.isDirectory())
    .map((entry) => entry.name)
    .sort();
  if (folders.length === 0) throw new Error(`No city folder in ${citiesDir}`);
  return folders.map((folder) => {
    const file = join(citiesDir, folder, 'city.yaml');
    const { centre, ...city } = readYamlConfig(file, CityConfigDto);
    if (city.slug !== folder) {
      throw new Error(`Invalid config file ${file}: slug must be the folder name "${folder}"`);
    }
    return {
      slug: city.slug,
      nameHi: toNfc(city.nameHi),
      nameEn: city.nameEn,
      stateCode: city.stateCode,
      centreLat: centre.lat,
      centreLng: centre.lng,
      status: city.status,
      promiseLineHi: toNfc(city.promiseLineHi),
      sortOrder: city.sortOrder,
    };
  });
}
