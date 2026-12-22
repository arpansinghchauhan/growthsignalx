import { loadAlerts } from '../../../core/config/app-config';
import { buildChannels, emailChannel, needsStartTls, telegramChannel } from '../services/channels';
import {
  CHECK_INTERVAL_MS,
  MonitoringSchedulerService,
} from '../services/monitoring-scheduler.service';
import { CheckJobProducer, SummaryJobProducer } from '../jobs/monitoring.jobs';
import { CONFIG, NOON } from './fakes';

const SMTP = 'smtp://bot%40example.org:secret@mail.example.org:587';

describe('notification channels (Feature007 §5)', () => {
  it('builds only the channels that are fully configured', () => {
    const names = (env: Record<string, string>) =>
      buildChannels(loadAlerts(env)).map((c) => c.name);
    expect(names({})).toEqual([]);
    expect(names({ SMTP_URL: SMTP })).toEqual([]);
    expect(names({ SMTP_URL: SMTP, ALERT_EMAIL_TO: 'a@example.org' })).toEqual(['email']);
    expect(names({ ALERT_TELEGRAM_TOKEN: 't' })).toEqual([]);
    expect(names({ ALERT_TELEGRAM_TOKEN: 't', ALERT_TELEGRAM_CHAT_ID: '1' })).toEqual(['telegram']);
  });

  it('refuses a bad or weakened SMTP_URL without repeating it', () => {
    expect(() => loadAlerts({ SMTP_URL: 'http://u:secret@x' })).toThrow(/smtp/);
    expect(() => loadAlerts({ SMTP_URL: `${SMTP}?tls.rejectUnauthorized=false` })).toThrow(/TLS/);
    expect(() => loadAlerts({ SMTP_URL: 'http://u:secret@x' })).not.toThrow(/secret/);
  });

  it('requires TLS from a remote smtp server', () => {
    expect(needsStartTls(SMTP)).toBe(true);
    expect(needsStartTls('smtps://u:p@mail.example.org:465')).toBe(false);
    expect(needsStartTls('smtp://localhost:1025')).toBe(false);
  });

  it('sends mail from the SMTP account and hides what the server said on failure', async () => {
    const sent: unknown[] = [];
    await emailChannel(SMTP, ['a@example.org'], {
      sendMail: async (message) => void sent.push(message),
    }).send('S', 'T');
    expect(sent).toEqual([
      { from: 'bot@example.org', to: ['a@example.org'], subject: 'S', text: 'T' },
    ]);
    const failing = emailChannel(SMTP, ['a@example.org'], {
      sendMail: () =>
        Promise.reject(Object.assign(new Error('550 a@example.org'), { code: 'EENVELOPE' })),
    });
    await expect(failing.send('S', 'T')).rejects.toThrow(/^SMTP send failed \(EENVELOPE\)$/);
  });

  it('posts to Telegram and keeps the token out of errors', async () => {
    const calls: [string, string][] = [];
    const ok = telegramChannel('TOKEN', '42', async (url, init) => {
      calls.push([String(url), String(init?.body)]);
      return new Response('{}', { status: 200 });
    });
    await ok.send('S', 'T');
    expect(calls[0]![0]).toBe('https://api.telegram.org/botTOKEN/sendMessage');
    expect(JSON.parse(calls[0]![1])).toEqual({ chat_id: '42', text: 'S\n\nT' });

    const refused = telegramChannel('TOKEN', '42', async () => new Response('', { status: 401 }));
    await expect(refused.send('S', 'T')).rejects.toThrow(/^Telegram refused.*401\)$/);
    const offline = telegramChannel('TOKEN', '42', () => Promise.reject(new Error('botTOKEN')));
    await expect(offline.send('S', 'T')).rejects.toThrow(/^Telegram could not be reached$/);
  });
});

describe('monitoring schedule (Feature007 §§4-5)', () => {
  function scheduler() {
    const enqueued: [string, object][] = [];
    const queue = {
      enqueue: async (job: { name: string }, data: object) => void enqueued.push([job.name, data]),
    };
    const service = new MonitoringSchedulerService(
      queue as never,
      new CheckJobProducer(),
      new SummaryJobProducer(),
      CONFIG,
    );
    return { service, enqueued };
  }

  it('enqueues one check per 15 minutes and one summary from 08:00 IST', async () => {
    const { service, enqueued } = scheduler();
    const eight = new Date('2026-12-22T02:30:00Z');
    await service.tick(new Date(eight.getTime() - 60_000));
    await service.tick(eight);
    await service.tick(new Date(eight.getTime() + 60_000));
    await service.tick(new Date(eight.getTime() + CHECK_INTERVAL_MS));
    expect(enqueued.map(([name]) => name)).toEqual([
      'monitoring.check',
      'monitoring.check',
      'monitoring.summary',
      'monitoring.check',
    ]);
    expect(enqueued[2]![1]).toEqual({ date: '2026-12-22' });
  });

  it('sends no summary when started long after 08:00', async () => {
    const { service, enqueued } = scheduler();
    await service.tick(NOON);
    expect(enqueued.map(([name]) => name)).toEqual(['monitoring.check']);
  });
});
