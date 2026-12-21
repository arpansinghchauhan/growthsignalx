import { join } from 'node:path';
import { loadConfig } from '../../../core/config/app-config';
import { CITY_IDS, FakeCitiesService } from '../../identity/tests/fakes';
import { loadChecklistConfigs } from '../services/checklist-config';
import { ChecklistService } from '../services/checklist.service';
import { checklistItem, FakeChecklist } from './fakes';

const repoRoot = join(__dirname, '../../../../../..');
const config = loadConfig(
  { DATABASE_URL: 'postgresql://u:p@localhost/x', NODE_ENV: 'test' },
  repoRoot,
);
const user = { id: 'u1', role: 'admin' } as never;

function setup() {
  const repository = new FakeChecklist();
  const audit = { capture: jest.fn() };
  const access = { visibleCityIds: async () => null, assertAllowed: async () => undefined };
  const service = new ChecklistService(
    repository as never,
    new FakeCitiesService() as never,
    audit as never,
    access,
    config,
  );
  return { repository, service, audit };
}

describe('checklist config', () => {
  it('reads the Kanpur file, leaving unconfirmed handles without a link', () => {
    const lines = loadChecklistConfigs(config.configDir);
    expect(lines.length).toBeGreaterThanOrEqual(11);
    expect(lines.find((l) => l.key === 'dm_social')).toMatchObject({
      citySlug: 'kanpur',
      url: null,
      frequency: 'daily',
    });
  });
});

describe('ChecklistService', () => {
  it('creates missing lines, updates changed ones and hides removed ones', async () => {
    const { repository, service } = setup();
    repository.items = [
      checklistItem({ id: 'gone', cityId: CITY_IDS.kanpur, key: 'gone' }),
      checklistItem({ id: 'ibja', cityId: CITY_IDS.kanpur, key: 'ibja', labelHi: 'old' }),
    ];
    await service.syncFromConfig();
    const [plan] = repository.plans;
    expect(plan!.remove).toEqual(['gone']);
    expect(plan!.update.map((l) => l.key)).toEqual(['ibja']);
    expect(plan!.create.length).toBe(loadChecklistConfigs(config.configDir).length - 1);
  });

  // 18:45 UTC is already the next day in India.
  const now = new Date('2026-12-20T18:45:00Z');

  it('uses the IST calendar day for today and for a tick', async () => {
    const { repository, service } = setup();
    repository.items = [checklistItem({ id: 'a' })];
    expect((await service.today(user, now)).date).toBe('2026-12-21');
    await service.tick(user, 'a', undefined, now);
    expect(repository.ticks[0]!.date.toISOString()).toBe('2026-12-21T00:00:00.000Z');
  });

  it.each([
    ['weekly', '2026-12-15', false],
    ['weekly', '2026-12-14', true],
    ['daily', '2026-12-01', false],
  ] as const)('a %s line last ticked on %s is overdue: %s', async (frequency, last, overdue) => {
    const { repository, service } = setup();
    repository.items = [checklistItem({ id: 'a', frequency })];
    repository.ticks = [
      {
        id: 't',
        itemId: 'a',
        date: new Date(`${last}T00:00:00Z`),
        tickedBy: 'u1',
        note: null,
        createdAt: now,
      },
    ];
    const [item] = (await service.today(user, now)).items;
    expect(item).toMatchObject({ overdue, today: null, lastTickedOn: last });
  });

  it('gives a new weekly line that was never ticked a week before it is overdue', async () => {
    const { repository, service } = setup();
    repository.items = [
      checklistItem({ id: 'a', frequency: 'weekly', createdAt: new Date('2026-12-20T00:00:00Z') }),
      checklistItem({ id: 'b', frequency: 'weekly', createdAt: new Date('2026-12-01T00:00:00Z') }),
    ];
    expect((await service.today(user, now)).items.map((i) => i.overdue)).toEqual([false, true]);
  });
});
