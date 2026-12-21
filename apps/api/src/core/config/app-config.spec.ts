import { resolve } from 'node:path';
import { assertSafeTestDatabase, loadConfig, migrationUrl } from './app-config';

const base = { DATABASE_URL: 'postgresql://u:p@db.example/dev' };

describe('loadConfig', () => {
  it('defaults to the local storage driver under the repository root', () => {
    const config = loadConfig(base, '/repo');
    expect(config.storage).toEqual({
      driver: 'local',
      localDir: resolve('/repo', '.data/storage'),
      publicUrl: 'http://localhost:3001/api/v1/dev/files',
      serveFiles: true,
    });
    expect(config.port).toBe(3001);
    expect(config.databaseUrl).toBe(base.DATABASE_URL);
  });

  it('does not serve local files in production', () => {
    const config = loadConfig(
      { ...base, ...brand, NODE_ENV: 'production', SESSION_SECRET: 's'.repeat(40) },
      '/repo',
    );
    expect(config.storage).toMatchObject({ serveFiles: false });
  });

  it.each(['development', 'test'])('serves local files in %s', (NODE_ENV) => {
    expect(loadConfig({ ...base, NODE_ENV }, '/repo').storage).toMatchObject({ serveFiles: true });
  });

  it('rejects an unknown NODE_ENV, so the file route cannot be on by accident', () => {
    expect(() => loadConfig({ ...base, NODE_ENV: 'staging' }, '/repo')).toThrow('NODE_ENV');
  });

  it('names a missing DATABASE_URL', () => {
    expect(() => loadConfig({}, '/repo')).toThrow('DATABASE_URL');
  });

  it('reads the s3 settings when the s3 driver is chosen', () => {
    const config = loadConfig(
      {
        ...base,
        STORAGE_DRIVER: 's3',
        S3_REGION: 'ap-south-1',
        S3_BUCKET: 'docs',
        S3_ACCESS_KEY: 'key',
        S3_SECRET_KEY: 'secret',
      },
      '/repo',
    );
    expect(config.storage).toEqual({
      driver: 's3',
      region: 'ap-south-1',
      bucket: 'docs',
      accessKey: 'key',
      secretKey: 'secret',
      endpoint: undefined,
    });
  });

  it('names a missing s3 setting', () => {
    expect(() => loadConfig({ ...base, STORAGE_DRIVER: 's3' }, '/repo')).toThrow('S3_REGION');
  });

  it.each([
    ['STORAGE_DRIVER', 'ftp'],
    ['PORT', 'abc'],
  ])('rejects an invalid %s', (name, value) => {
    expect(() => loadConfig({ ...base, [name]: value }, '/repo')).toThrow(name);
  });
});

describe('assertSafeTestDatabase', () => {
  const dev = 'postgresql://u:p@ep-dev.example.neon.tech/app';

  it('returns a test database that differs from the dev database', () => {
    const test = 'postgresql://u:p@ep-test.example.neon.tech/app';
    expect(assertSafeTestDatabase({ DATABASE_URL: dev, TEST_DATABASE_URL: test })).toBe(test);
  });

  it('refuses when TEST_DATABASE_URL is missing', () => {
    expect(() => assertSafeTestDatabase({ DATABASE_URL: dev })).toThrow('TEST_DATABASE_URL');
  });

  it('refuses the dev database, including through its pooled host', () => {
    const pooled = 'postgresql://other:x@ep-dev-pooler.example.neon.tech/app?sslmode=require';
    expect(() => assertSafeTestDatabase({ DATABASE_URL: dev, TEST_DATABASE_URL: pooled })).toThrow(
      'same database',
    );
  });

  it('ignores host case and treats loopback names as the same host', () => {
    const upper = 'postgresql://u:p@EP-DEV.example.neon.tech/app';
    expect(() => assertSafeTestDatabase({ DATABASE_URL: dev, TEST_DATABASE_URL: upper })).toThrow(
      'same database',
    );
    const local = 'postgresql://u:p@localhost:5432/app';
    for (const host of ['127.0.0.1', 'LOCALHOST', '[::1]']) {
      expect(() =>
        assertSafeTestDatabase({
          DATABASE_URL: local,
          TEST_DATABASE_URL: `postgresql://u:p@${host}:5432/app`,
        }),
      ).toThrow('same database');
    }
  });
});

describe('migrationUrl', () => {
  const pooled = 'postgresql://u:p@ep-dev-pooler.example.neon.tech/app';
  const direct = 'postgresql://u:p@ep-dev.example.neon.tech/app';

  it('prefers the direct URL of the same database', () => {
    expect(migrationUrl({ DATABASE_URL: pooled, DATABASE_URL_UNPOOLED: direct })).toBe(direct);
  });

  it('ignores a direct URL that points somewhere else', () => {
    const local = 'postgresql://u:p@localhost:5432/app';
    expect(migrationUrl({ DATABASE_URL: local, DATABASE_URL_UNPOOLED: direct })).toBe(local);
  });

  it('uses DATABASE_URL when there is no direct URL', () => {
    expect(migrationUrl({ DATABASE_URL: pooled })).toBe(pooled);
  });
});

describe('loadConfig validation', () => {
  it('reads NODE_ENV, defaulting to development', () => {
    expect(loadConfig(base, '/repo').nodeEnv).toBe('development');
    expect(loadConfig({ ...base, NODE_ENV: 'test' }, '/repo').nodeEnv).toBe('test');
  });

  it.each([
    ['NODE_ENV', 'prod'],
    ['DATABASE_URL', 'mysql://u:p@h/db'],
    ['DATABASE_URL', 'not a url'],
  ])('rejects %s=%s by name, without printing the value', (name, value) => {
    let message = '';
    try {
      loadConfig({ ...base, [name]: value }, '/repo');
    } catch (error) {
      message = (error as Error).message;
    }
    expect(message).toContain(name);
    expect(message).not.toContain('u:p');
  });
});

const brand = { BRAND_NAME: 'Acme', BOT_CONTACT_URL: 'https://acme.example/bot' };

describe('loadConfig collection identity (ADR-0004)', () => {
  const production = { ...base, SESSION_SECRET: 's'.repeat(40), NODE_ENV: 'production' };

  it('reads the brand and the contact URL for the User-Agent', () => {
    expect(loadConfig({ ...base, ...brand }, '/repo').collection).toEqual({
      botName: 'Acme',
      botContactUrl: 'https://acme.example/bot',
    });
  });

  it('uses a placeholder identity in development and tests', () => {
    expect(loadConfig(base, '/repo').collection).toEqual({
      botName: 'dev-collector',
      botContactUrl: 'http://localhost/bot',
    });
  });

  it('refuses to start in production without both values', () => {
    expect(() => loadConfig(production, '/repo')).toThrow('BRAND_NAME');
    expect(() => loadConfig({ ...production, BRAND_NAME: 'Acme' }, '/repo')).toThrow(
      'BOT_CONTACT_URL',
    );
    expect(loadConfig({ ...production, ...brand }, '/repo').collection.botName).toBe('Acme');
  });

  it('refuses a contact URL that is not a URL', () => {
    expect(() => loadConfig({ ...base, BOT_CONTACT_URL: 'contact us' }, '/repo')).toThrow(
      'BOT_CONTACT_URL',
    );
  });
});

describe('loadConfig auth', () => {
  const secret = 's'.repeat(40);

  it('uses SESSION_SECRET and marks cookies Secure only in production', () => {
    expect(
      loadConfig({ ...base, ...brand, SESSION_SECRET: secret, NODE_ENV: 'production' }, '/repo')
        .auth,
    ).toEqual({
      sessionSecret: secret,
      secureCookies: true,
      totpIssuer: 'GrowthSignalX Admin',
      bootstrapAdmin: undefined,
    });
    expect(
      loadConfig({ ...base, SESSION_SECRET: secret, TOTP_ISSUER: 'Ops' }, '/repo').auth,
    ).toMatchObject({
      secureCookies: false,
      totpIssuer: 'Ops',
    });
  });

  it('refuses to start in production without a SESSION_SECRET', () => {
    expect(() => loadConfig({ ...base, NODE_ENV: 'production' }, '/repo')).toThrow(
      'SESSION_SECRET',
    );
  });

  it('refuses a short secret, without repeating it', () => {
    expect(() => loadConfig({ ...base, SESSION_SECRET: 'hunter2' }, '/repo')).toThrow(
      expect.objectContaining({ message: expect.not.stringContaining('hunter2') }),
    );
  });

  it('reads the bootstrap admin, and wants both values or neither', () => {
    const both = { ADMIN_BOOTSTRAP_EMAIL: ' a@b.org ', ADMIN_BOOTSTRAP_PASSWORD: 'pw-pw-pw-pw-1' };
    expect(loadConfig({ ...base, ...both }, '/repo').auth.bootstrapAdmin).toEqual({
      email: 'a@b.org',
      password: 'pw-pw-pw-pw-1',
    });
    expect(() => loadConfig({ ...base, ADMIN_BOOTSTRAP_EMAIL: 'a@b.org' }, '/repo')).toThrow(
      'ADMIN_BOOTSTRAP',
    );
    expect(() =>
      loadConfig({ ...base, ADMIN_BOOTSTRAP_PASSWORD: 'x'.repeat(12) }, '/repo'),
    ).toThrow(expect.objectContaining({ message: expect.not.stringContaining('xxxx') }));
  });

  it('makes a different throwaway secret per load in development and tests', () => {
    const a = loadConfig(base, '/repo').auth.sessionSecret;
    const b = loadConfig(base, '/repo').auth.sessionSecret;
    expect(a).toHaveLength(64);
    expect(a).not.toBe(b);
  });
});

describe('loadConfig processing (ADR-0005)', () => {
  it('renders at 170 DPI and 30 pages unless told otherwise', () => {
    expect(loadConfig(base, '/repo').processing).toMatchObject({
      renderDpi: 170,
      renderMaxPages: 30,
    });
  });

  it('runs the mock AI client without a key and has default models', () => {
    expect(loadConfig(base, '/repo').processing).toMatchObject({
      anthropicApiKey: undefined,
      modelTriage: 'claude-haiku-5-5',
      modelExtract: 'claude-sonnet-5-5',
      draftEditions: [],
    });
  });

  it('reads the key and the model names', () => {
    expect(
      loadConfig(
        { ...base, ANTHROPIC_API_KEY: ' k ', MODEL_TRIAGE: 'm-a', MODEL_EXTRACT: 'm-b' },
        '/repo',
      ).processing,
    ).toMatchObject({ anthropicApiKey: 'k', modelTriage: 'm-a', modelExtract: 'm-b' });
  });

  it('reads RENDER_DPI and RENDER_MAX_PAGES', () => {
    expect(
      loadConfig({ ...base, RENDER_DPI: '200', RENDER_MAX_PAGES: '12' }, '/repo').processing,
    ).toMatchObject({ renderDpi: 200, renderMaxPages: 12 });
  });

  it.each([['149'], ['201'], ['abc'], ['170.5']])('refuses RENDER_DPI %s', (value) => {
    expect(() => loadConfig({ ...base, RENDER_DPI: value }, '/repo')).toThrow('RENDER_DPI');
  });

  it('refuses a page limit above the spec maximum of 30', () => {
    expect(() => loadConfig({ ...base, RENDER_MAX_PAGES: '31' }, '/repo')).toThrow(
      'RENDER_MAX_PAGES',
    );
  });

  it('refuses a page limit below 1', () => {
    expect(() => loadConfig({ ...base, RENDER_MAX_PAGES: '0' }, '/repo')).toThrow(
      'RENDER_MAX_PAGES',
    );
  });
});
