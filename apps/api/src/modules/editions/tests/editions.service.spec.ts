import { cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Logger } from '@nestjs/common';
import { AppConfig } from '../../../core/config/app-config';
import { findRepoRoot } from '../../../core/config/env';
import { EditionRepository } from '../repositories/edition.repository';
import { EditionsService, normaliseHost } from '../services/editions.service';
import { FakeEditionRepository } from './fake-edition.repository';

const realEditions = join(findRepoRoot(), 'config/editions');

describe('EditionsService', () => {
  let configDir: string;
  let repository: FakeEditionRepository;

  const serviceWith = (defaultEdition?: string) =>
    new EditionsService(
      repository as unknown as EditionRepository,
      { configDir, defaultEdition } as AppConfig,
    );
  const edit = (slug: string, change: (yaml: string) => string) => {
    const file = join(configDir, 'editions', `${slug}.yaml`);
    writeFileSync(file, change(readFileSync(file, 'utf8')));
  };

  beforeAll(() => Logger.overrideLogger(false));
  beforeEach(() => {
    configDir = mkdtempSync(join(tmpdir(), 'gsx-editions-'));
    cpSync(realEditions, join(configDir, 'editions'), { recursive: true });
    repository = new FakeEditionRepository();
  });
  afterEach(() => rmSync(configDir, { recursive: true, force: true }));

  it('syncs both edition files into rows', async () => {
    await serviceWith().onApplicationBootstrap();
    expect(repository.rows.map((row) => [row.slug, row.status])).toEqual([
      ['growthsignalx', 'planned'],
      ['jaankar-bano', 'live'],
    ]);
  });

  it.each([
    ['jaankarbano.com', 'jaankar-bano'],
    ['www.jaankarbano.in', 'jaankar-bano'],
    ['growthsignalx.com', 'growthsignalx'],
    ['GrowthSignalX.in.:443', 'growthsignalx'],
    ['example.org', 'jaankar-bano'],
    ['localhost:3000', 'jaankar-bano'],
    ['notgrowthsignalx.com', 'jaankar-bano'],
  ])('resolves %s to %s', async (host, slug) => {
    const service = serviceWith();
    await service.syncFromConfig();
    expect(service.resolve(host).slug).toBe(slug);
  });

  it('keeps writing instructions out of what it returns', async () => {
    const service = serviceWith();
    await service.syncFromConfig();
    const edition = service.resolve('growthsignalx.com');
    for (const key of ['voice', 'contentTypeWeights', 'bannedWords']) {
      expect(edition).not.toHaveProperty(key);
    }
  });

  it('serves DEFAULT_EDITION to unknown hosts when it is set', async () => {
    const service = serviceWith('growthsignalx');
    await service.syncFromConfig();
    expect(service.resolve('example.org').slug).toBe('growthsignalx');
  });

  it('refuses an edition file named .yml instead of silently ignoring it', async () => {
    writeFileSync(join(configDir, 'editions', 'extra.yml'), 'slug: extra\n');
    await expect(serviceWith().syncFromConfig()).rejects.toThrow('must end in .yaml');
    expect(repository.rows).toHaveLength(0);
  });

  it('refuses a DEFAULT_EDITION that no file defines', async () => {
    await expect(serviceWith('nope').syncFromConfig()).rejects.toThrow('DEFAULT_EDITION "nope"');
    expect(repository.rows).toHaveLength(0);
  });

  it('writes nothing when unchanged, and only updates what changed', async () => {
    const service = serviceWith();
    await service.syncFromConfig();
    // Postgres returns json keys in its own order; that is not a change.
    const row = repository.rows[0]!;
    row.contentTypeWeights = Object.fromEntries(
      Object.entries(row.contentTypeWeights as Record<string, number>).reverse(),
    );
    await service.syncFromConfig();
    expect(repository.syncs).toBe(1);
    edit('jaankar-bano', (yaml) => yaml.replace('theme: jaankar', 'theme: other'));
    await service.syncFromConfig();
    expect(repository.syncs).toBe(2);
    expect(service.resolve('jaankarbano.com').theme).toBe('other');
  });

  it('ignores a row that no file defines', async () => {
    const service = serviceWith();
    await service.syncFromConfig();
    repository.rows.push({ ...repository.rows[0]!, slug: 'old', domains: ['old.example'] });
    await service.syncFromConfig();
    expect(service.exists('old')).toBe(false);
    expect(service.resolve('old.example').slug).toBe('jaankar-bano');
  });

  it.each([
    [
      'a domain used twice',
      (yaml: string) => yaml.replace('[jaankarbano.com', '[growthsignalx.com'),
      /domain growthsignalx\.com already belongs to growthsignalx/,
    ],
    [
      'a domain with a port',
      (yaml: string) => yaml.replace('[jaankarbano.com', '["jaankarbano.com:443"'),
      /jaankar-bano.*domains/,
    ],
    [
      'a slug unlike the file name',
      (yaml: string) => yaml.replace('slug: jaankar-bano', 'slug: jaankar'),
      /slug must be the file name/,
    ],
    [
      'a default language it does not offer',
      (yaml: string) => yaml.replace('languages: [hi, en]', 'languages: [en]'),
      /defaultLanguage must be one of languages/,
    ],
    [
      'a weight that is not a number',
      (yaml: string) => yaml.replace('benefit: 1.0', 'benefit: high'),
      /contentTypeWeights/,
    ],
    [
      'no default edition',
      (yaml: string) => yaml.replace('isDefault: true', 'isDefault: false'),
      /isDefault \(found 0\)/,
    ],
  ])('refuses %s and writes nothing', async (_case, change, message) => {
    edit('jaankar-bano', change);
    await expect(serviceWith().syncFromConfig()).rejects.toThrow(message);
    expect(repository.rows).toHaveLength(0);
  });

  it('cannot resolve before the sync', () => {
    expect(() => serviceWith().resolve('jaankarbano.com')).toThrow('not synced');
  });

  it('normalises hosts', () => {
    expect(normaliseHost(' WWW.Example.COM.:8080 ')).toBe('www.example.com');
  });
});
