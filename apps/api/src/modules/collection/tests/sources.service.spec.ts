import { cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Logger } from '@nestjs/common';
import { AppConfig } from '../../../core/config/app-config';
import { findRepoRoot } from '../../../core/config/env';
import { CitiesService } from '../../cities/services/cities.service';
import { SOURCE_SYNC_ACTOR, SourceRepository } from '../repositories/source.repository';
import { loadSourceConfigs } from '../services/source-config';
import { SourcesService } from '../services/sources.service';
import { FakeSourceRepository } from './fake-source.repository';

const realConfig = join(findRepoRoot(), 'config');

describe('SourcesService', () => {
  let configDir: string;
  let repository: FakeSourceRepository;
  let cityIds: Map<string, string>;

  const serviceFor = (dir: string) =>
    new SourcesService(
      repository as unknown as SourceRepository,
      { idsBySlugs: async () => cityIds } as unknown as CitiesService,
      { configDir: dir } as AppConfig,
    );
  const sharedFile = () => join(configDir, 'shared/sources.yaml');
  const kanpurFile = () => join(configDir, 'cities/kanpur/sources.yaml');
  const row = (key: string) => repository.rows.find((r) => r.key === key)!;

  beforeAll(() => Logger.overrideLogger(false));
  beforeEach(() => {
    configDir = mkdtempSync(join(tmpdir(), 'gsx-sources-'));
    cpSync(join(realConfig, 'shared'), join(configDir, 'shared'), { recursive: true });
    cpSync(join(realConfig, 'cities'), join(configDir, 'cities'), { recursive: true });
    repository = new FakeSourceRepository();
    cityIds = new Map([['kanpur', 'kanpur-id']]);
  });
  afterEach(() => rmSync(configDir, { recursive: true, force: true }));

  it('syncs the repository config: shared sources have no city, Kanpur sources have its id', async () => {
    await serviceFor(realConfig).syncFromConfig();
    expect(repository.rows).toHaveLength(loadSourceConfigs(realConfig).length);
    expect(row('rbi_press')).toMatchObject({ cityId: null, method: 'rss', stateCode: null });
    expect(row('upsssc_notices')).toMatchObject({
      cityId: null,
      stateCode: 'UP',
      status: 'active',
    });
    expect(row('district_office_notices')).toMatchObject({
      cityId: 'kanpur-id',
      tier: 'A',
      priority: 'daily_core',
      schedule: '0 7,13,19 * * *',
    });
    expect(row('rbi_press').extraUrls).toEqual(['https://rbi.org.in/notifications_rss.xml']);
  });

  it('registers the v1 adapter keys and the manual sources', () => {
    const sources = loadSourceConfigs(realConfig);
    const adapters = sources.filter((s) => s.method !== 'manual' && s.method !== 'offline');
    expect(adapters.map((s) => s.key).sort()).toEqual(
      [
        'district_office_notices',
        'district_tenders',
        'district_recruitment',
        'district_past_notices',
        'kmc_tenders',
        'kda_home',
        'up_info_cabinet',
        'up_info_cm_press',
        'upsssc_notices',
        'uppsc_notices',
        'upbocw_home',
        'up_msme_schemes',
        'rbi_press',
        'pib_rss',
      ].sort(),
    );
    const manual = sources.filter((s) => s.method === 'manual' || s.method === 'offline');
    expect(manual).toHaveLength(12);
    expect(manual.every((s) => s.schedule === null && !s.needsJs)).toBe(true);
    expect(sources.find((s) => s.key === 'notice_boards')!.method).toBe('offline');
    expect(sources.find((s) => s.key === 'kesco')).toMatchObject({
      method: 'manual',
      priority: 'daily',
      notes: expect.stringContaining('TLS certificate error'),
    });
  });

  it('writes nothing when the config has not changed', async () => {
    const service = serviceFor(configDir);
    await service.syncFromConfig();
    await service.syncFromConfig();
    expect(repository.syncs).toBe(1);
  });

  it('updates a changed field in place and keeps status and counters', async () => {
    const service = serviceFor(configDir);
    await service.syncFromConfig();
    Object.assign(row('kmc_tenders'), { consecutiveFailures: 2, lastSuccessAt: new Date(1) });
    writeFileSync(
      kanpurFile(),
      readFileSync(kanpurFile(), 'utf8').replace('"0 8,18 * * *"', '"0 9,19 * * *"'),
    );
    await service.syncFromConfig();
    expect(row('kmc_tenders')).toMatchObject({
      schedule: '0 9,19 * * *',
      consecutiveFailures: 2,
      status: 'active',
    });
    expect(repository.rows).toHaveLength(loadSourceConfigs(realConfig).length);
  });

  it('a manual pause survives a re-sync, even when the config changes', async () => {
    const service = serviceFor(configDir);
    await service.syncFromConfig();
    row('kda_home').status = 'paused';
    writeFileSync(
      kanpurFile(),
      readFileSync(kanpurFile(), 'utf8').replace('"15 8,18 * * *"', '"15 9,19 * * *"'),
    );
    await service.syncFromConfig();
    expect(row('kda_home')).toMatchObject({ status: 'paused', schedule: '15 9,19 * * *' });
  });

  it('leaves an unavailable source unavailable', async () => {
    const service = serviceFor(configDir);
    await service.syncFromConfig();
    row('kmc_tenders').status = 'unavailable';
    await service.syncFromConfig();
    expect(row('kmc_tenders').status).toBe('unavailable');
  });

  it('pauses a key that left the config and never deletes it', async () => {
    const service = serviceFor(configDir);
    await service.syncFromConfig();
    writeFileSync(
      sharedFile(),
      readFileSync(sharedFile(), 'utf8').replace(
        / {2}- key: pib_rss[\s\S]*?\n\nmanual/,
        '\nmanual',
      ),
    );
    await service.syncFromConfig();
    expect(row('pib_rss').status).toBe('paused');
    expect(row('rbi_press').status).toBe('active');
    expect(row('pib_rss').updatedBy).toBe(SOURCE_SYNC_ACTOR);
  });

  it('records the sync as the actor on created rows', async () => {
    await serviceFor(configDir).syncFromConfig();
    expect(row('rbi_press')).toMatchObject({
      createdBy: SOURCE_SYNC_ACTOR,
      updatedBy: SOURCE_SYNC_ACTOR,
    });
  });

  it('a key that returns stays paused until an admin resumes it', async () => {
    const service = serviceFor(configDir);
    await service.syncFromConfig();
    const original = readFileSync(sharedFile(), 'utf8');
    writeFileSync(
      sharedFile(),
      original.replace(/ {2}- key: pib_rss[\s\S]*?\n\nmanual/, '\nmanual'),
    );
    await service.syncFromConfig();
    writeFileSync(sharedFile(), original);
    await service.syncFromConfig();
    expect(row('pib_rss').status).toBe('paused');
  });

  it('refuses a city file that names another city, and a duplicate key', async () => {
    writeFileSync(
      kanpurFile(),
      readFileSync(kanpurFile(), 'utf8').replace('city: kanpur', 'city: agra'),
    );
    await expect(serviceFor(configDir).syncFromConfig()).rejects.toThrow(/city must be "kanpur"/);
    cpSync(join(realConfig, 'cities/kanpur/sources.yaml'), kanpurFile());
    writeFileSync(
      kanpurFile(),
      readFileSync(kanpurFile(), 'utf8').replace('key: kmc_tenders', 'key: rbi_press'),
    );
    await expect(serviceFor(configDir).syncFromConfig()).rejects.toThrow(
      /"rbi_press" is used twice/,
    );
    expect(repository.syncs).toBe(0);
  });

  it('refuses an unknown field or value, naming the file, and writes nothing', async () => {
    writeFileSync(
      sharedFile(),
      readFileSync(sharedFile(), 'utf8').replace('    tier: A', '    tier: Z'),
    );
    await expect(serviceFor(configDir).syncFromConfig()).rejects.toThrow(/sources\.yaml/);
    expect(repository.syncs).toBe(0);
  });

  it('refuses sources of a city that is not synced', async () => {
    cityIds = new Map();
    await expect(serviceFor(configDir).syncFromConfig()).rejects.toThrow(/kanpur/);
  });

  it('syncs on boot', async () => {
    await serviceFor(configDir).onApplicationBootstrap();
    expect(repository.rows.length).toBeGreaterThan(0);
  });
});
