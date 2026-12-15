import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Logger } from '@nestjs/common';
import { AppConfig } from '../../../core/config/app-config';
import { findRepoRoot } from '../../../core/config/env';
import { CityRepository } from '../repositories/city.repository';
import { CitiesService } from '../services/cities.service';
import { FakeCityRepository } from './fake-city.repository';

const realConfig = join(findRepoRoot(), 'config');
const kanpurYaml = readFileSync(join(realConfig, 'cities/kanpur/city.yaml'), 'utf8');
const fixtureCity = kanpurYaml
  .replace('slug: kanpur', 'slug: testpur')
  .replace('nameEn: Kanpur', 'nameEn: Testpur')
  .replace('sortOrder: 1', 'sortOrder: 9');

describe('CitiesService', () => {
  let configDir: string;
  let repository: FakeCityRepository;
  let service: CitiesService;

  const serviceFor = (dir: string) =>
    new CitiesService(repository as unknown as CityRepository, { configDir: dir } as AppConfig);

  const addCity = (slug: string, yaml?: string) => {
    mkdirSync(join(configDir, 'cities', slug), { recursive: true });
    if (yaml !== undefined) writeFileSync(join(configDir, 'cities', slug, 'city.yaml'), yaml);
  };

  beforeAll(() => Logger.overrideLogger(false));
  beforeEach(() => {
    configDir = mkdtempSync(join(tmpdir(), 'gsx-cities-'));
    cpSync(join(realConfig, 'cities/kanpur'), join(configDir, 'cities/kanpur'), {
      recursive: true,
    });
    repository = new FakeCityRepository();
    service = serviceFor(configDir);
  });
  afterEach(() => rmSync(configDir, { recursive: true, force: true }));

  it('syncs the repository config: Kanpur is the one live city', async () => {
    await serviceFor(realConfig).onApplicationBootstrap();
    const cities = await service.list();
    expect(cities.filter((city) => city.status === 'live').map((city) => city.slug)).toEqual([
      'kanpur',
    ]);
    expect(cities[0]).toEqual({
      slug: 'kanpur',
      nameHi: 'कानपुर'.normalize('NFC'),
      nameEn: 'Kanpur',
      stateCode: 'UP',
      centre: { lat: 26.4499, lng: 80.3319 },
      status: 'live',
      promiseLineHi: 'कानपुर में आपका फायदा, बिना दलाल'.normalize('NFC'),
    });
  });

  it('adds a second city from a new folder, with no code change', async () => {
    await service.syncFromConfig();
    expect(await service.list()).toHaveLength(1);
    addCity('testpur', fixtureCity);
    await service.syncFromConfig();
    expect((await service.list()).map((city) => city.slug)).toEqual(['kanpur', 'testpur']);
  });

  it('writes nothing when the config has not changed', async () => {
    await service.syncFromConfig();
    await service.syncFromConfig();
    expect(repository.syncs).toBe(1);
    expect(repository.rows).toHaveLength(1);
  });

  it('updates a changed city in place', async () => {
    await service.syncFromConfig();
    addCity('kanpur', kanpurYaml.replace('status: live', 'status: coming_soon'));
    await service.syncFromConfig();
    expect(repository.rows).toHaveLength(1);
    expect((await service.list())[0]!.status).toBe('coming_soon');
  });

  it('soft-deletes a city whose folder is gone and restores it when it returns', async () => {
    addCity('testpur', fixtureCity);
    await service.syncFromConfig();
    rmSync(join(configDir, 'cities/testpur'), { recursive: true });
    await service.syncFromConfig();
    expect((await service.list()).map((city) => city.slug)).toEqual(['kanpur']);
    expect(repository.rows).toHaveLength(2);
    addCity('testpur', fixtureCity);
    await service.syncFromConfig();
    expect(await service.list()).toHaveLength(2);
    expect(repository.rows).toHaveLength(2);
  });

  it.each([
    ['has no city.yaml', undefined, /Missing config file.*testpur.*city\.yaml/],
    ['names another slug', kanpurYaml, /testpur.*slug must be the folder name/],
    ['has a bad status', fixtureCity.replace('status: live', 'status: open'), /testpur.*status/],
    ['has a bad latitude', fixtureCity.replace('lat: 26.4499', 'lat: 260'), /testpur.*centre\.lat/],
  ])('refuses a folder that %s, naming the file, and writes nothing', async (_c, yaml, message) => {
    addCity('testpur', yaml);
    await expect(service.onApplicationBootstrap()).rejects.toThrow(message);
    expect(repository.rows).toHaveLength(0);
  });

  it('refuses an empty cities folder rather than removing every city', async () => {
    await service.syncFromConfig();
    rmSync(join(configDir, 'cities/kanpur'), { recursive: true });
    await expect(service.syncFromConfig()).rejects.toThrow('No city folder');
    expect(await service.list()).toHaveLength(1);
  });
});
