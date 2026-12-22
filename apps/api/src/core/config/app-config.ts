import { randomBytes } from 'node:crypto';
import { resolve } from 'node:path';

export type StorageConfig =
  | {
      driver: 'local';
      localDir: string;
      /** Base of signed links to the dev file route. */
      publicUrl: string;
      /** The dev file route is off in production. */
      serveFiles: boolean;
    }
  | {
      driver: 's3';
      region: string;
      bucket: string;
      accessKey: string;
      secretKey: string;
      endpoint: string | undefined;
    };

export interface AuthConfig {
  /** Signs access tokens and, through HKDF, seals TOTP secrets. */
  sessionSecret: string;
  /** Refresh cookie `Secure` flag: on everywhere except local development and tests. */
  secureCookies: boolean;
  /** Name shown in the authenticator app. */
  totpIssuer: string;
  /** First admin, created on boot when none exists (Feature002 §4). Both values or neither. */
  bootstrapAdmin: { email: string; password: string } | undefined;
}

export interface CollectionConfig {
  /** Product name in the collector's User-Agent (`BRAND_NAME`). */
  botName: string;
  /** Page that tells a site owner who runs the collector (`BOT_CONTACT_URL`, ADR-0004). */
  botContactUrl: string;
}

export interface ProcessingConfig {
  /** Resolution of PDF page images (`RENDER_DPI`, 150–200, ADR-0005). */
  renderDpi: number;
  /** Pages rendered per document (`RENDER_MAX_PAGES`, default 30). */
  renderMaxPages: number;
  /** `ANTHROPIC_API_KEY`; empty means the deterministic mock client runs (ADR-0011). */
  anthropicApiKey: string | undefined;
  /** `MODEL_TRIAGE`: the model for the triage step. */
  modelTriage: string;
  /** `MODEL_EXTRACT`: the vision model for extraction. */
  modelExtract: string;
}

/** Where health alerts go (Feature007 §5). A channel with a missing value is off. */
export interface AlertsConfig {
  /** `SMTP_URL`: `smtp://` or `smtps://` with the credentials in it. */
  smtpUrl: string | undefined;
  /** `ALERT_EMAIL_TO`: one address, or several separated by commas. */
  emailTo: string[];
  telegramToken: string | undefined;
  telegramChatId: string | undefined;
}

const NODE_ENVS = ['development', 'test', 'production'] as const;
export type NodeEnv = (typeof NODE_ENVS)[number];

export interface AppConfig {
  nodeEnv: NodeEnv;
  port: number;
  databaseUrl: string;
  storage: StorageConfig;
  /** The `config/` folder: cities, editions and shared settings. */
  configDir: string;
  /** Edition served to unknown hosts; unset means the one config/editions marks as default. */
  defaultEdition: string | undefined;
  auth: AuthConfig;
  collection: CollectionConfig;
  processing: ProcessingConfig;
  alerts: AlertsConfig;
}

type Env = Record<string, string | undefined>;

export function requireVar(env: Env, name: string): string {
  const value = env[name];
  if (!value) throw new Error(`Missing required environment variable ${name}`);
  return value;
}

/** Names the variable and never repeats its value, which may hold a password. */
function requirePostgresUrl(env: Env, name: string): string {
  const value = requireVar(env, name);
  if (!/^postgres(ql)?:\/\//.test(value) || !URL.canParse(value)) {
    throw new Error(`${name} must be a postgresql:// URL`);
  }
  return value;
}

function loadNodeEnv(env: Env): NodeEnv {
  const value = env.NODE_ENV || 'development';
  const known = NODE_ENVS.find((name) => name === value);
  if (!known) throw new Error(`NODE_ENV must be one of: ${NODE_ENVS.join(', ')}`);
  return known;
}

function loadStorage(env: Env, rootDir: string, port: number, nodeEnv: NodeEnv): StorageConfig {
  const driver = env.STORAGE_DRIVER || 'local';
  if (driver === 'local') {
    return {
      driver,
      localDir: resolve(rootDir, env.STORAGE_LOCAL_DIR || '.data/storage'),
      publicUrl: `http://localhost:${port}/api/v1/dev/files`,
      serveFiles: nodeEnv === 'development' || nodeEnv === 'test',
    };
  }
  if (driver !== 's3') throw new Error('STORAGE_DRIVER must be "local" or "s3"');
  return {
    driver,
    region: requireVar(env, 'S3_REGION'),
    bucket: requireVar(env, 'S3_BUCKET'),
    accessKey: requireVar(env, 'S3_ACCESS_KEY'),
    secretKey: requireVar(env, 'S3_SECRET_KEY'),
    endpoint: env.S3_ENDPOINT || undefined,
  };
}

const MIN_SECRET_LENGTH = 32;

function loadAuth(env: Env, nodeEnv: NodeEnv): AuthConfig {
  let sessionSecret = env.SESSION_SECRET;
  if (!sessionSecret) {
    if (nodeEnv === 'production')
      throw new Error('Missing required environment variable SESSION_SECRET');
    // Dev and tests: a secret that lives only as long as this process, so sessions end on restart.
    sessionSecret = randomBytes(32).toString('hex');
  } else if (sessionSecret.length < MIN_SECRET_LENGTH) {
    throw new Error(`SESSION_SECRET must be at least ${MIN_SECRET_LENGTH} characters`);
  }
  const email = env.ADMIN_BOOTSTRAP_EMAIL?.trim();
  const password = env.ADMIN_BOOTSTRAP_PASSWORD;
  if (Boolean(email) !== Boolean(password)) {
    throw new Error('ADMIN_BOOTSTRAP_EMAIL and ADMIN_BOOTSTRAP_PASSWORD must be set together');
  }
  return {
    sessionSecret,
    secureCookies: nodeEnv === 'production',
    totpIssuer: env.TOTP_ISSUER || 'GrowthSignalX Admin',
    bootstrapAdmin: email && password ? { email, password } : undefined,
  };
}

function loadCollection(env: Env, nodeEnv: NodeEnv): CollectionConfig {
  const botName = env.BRAND_NAME?.trim();
  const botContactUrl = env.BOT_CONTACT_URL?.trim();
  if (nodeEnv === 'production') {
    // A collector must say who it is (ADR-0004), so production refuses to start without it.
    requireVar(env, 'BRAND_NAME');
    requireVar(env, 'BOT_CONTACT_URL');
  }
  if (botContactUrl && !URL.canParse(botContactUrl)) {
    throw new Error('BOT_CONTACT_URL must be a URL');
  }
  // Dev and tests never reach a live site, so a placeholder identity is enough there.
  return {
    botName: botName || 'dev-collector',
    botContactUrl: botContactUrl || 'http://localhost/bot',
  };
}

function intInRange(env: Env, name: string, fallback: number, min: number, max: number): number {
  const raw = env[name]?.trim();
  if (!raw) return fallback;
  const value = Number(raw);
  if (!Number.isInteger(value) || value < min || value > max) {
    throw new Error(`${name} must be a whole number from ${min} to ${max}`);
  }
  return value;
}

export function loadProcessing(env: Env): ProcessingConfig {
  return {
    renderDpi: intInRange(env, 'RENDER_DPI', 170, 150, 200),
    renderMaxPages: intInRange(env, 'RENDER_MAX_PAGES', 30, 1, 30),
    anthropicApiKey: env.ANTHROPIC_API_KEY?.trim() || undefined,
    modelTriage: env.MODEL_TRIAGE?.trim() || 'claude-haiku-5-5',
    modelExtract: env.MODEL_EXTRACT?.trim() || 'claude-sonnet-5-5',
  };
}

export function loadAlerts(env: Env): AlertsConfig {
  const smtpUrl = env.SMTP_URL?.trim() || undefined;
  // Never repeats the value: it holds the SMTP password.
  if (smtpUrl && (!/^smtps?:\/\//.test(smtpUrl) || !URL.canParse(smtpUrl))) {
    throw new Error('SMTP_URL must be an smtp:// or smtps:// URL');
  }
  if (smtpUrl && /rejectUnauthorized|ignoreTLS/i.test(smtpUrl)) {
    throw new Error('SMTP_URL must not weaken TLS verification');
  }
  return {
    smtpUrl,
    emailTo: (env.ALERT_EMAIL_TO ?? '')
      .split(',')
      .map((address) => address.trim())
      .filter(Boolean),
    telegramToken: env.ALERT_TELEGRAM_TOKEN?.trim() || undefined,
    telegramChatId: env.ALERT_TELEGRAM_CHAT_ID?.trim() || undefined,
  };
}

export function loadConfig(env: Env, rootDir: string): AppConfig {
  const port = Number(env.PORT || 3001);
  if (!Number.isInteger(port) || port <= 0) throw new Error('PORT must be a positive integer');
  const nodeEnv = loadNodeEnv(env);
  return {
    nodeEnv,
    port,
    databaseUrl: requirePostgresUrl(env, 'DATABASE_URL'),
    storage: loadStorage(env, rootDir, port, nodeEnv),
    configDir: resolve(rootDir, 'config'),
    defaultEdition: env.DEFAULT_EDITION || undefined,
    auth: loadAuth(env, nodeEnv),
    collection: loadCollection(env, nodeEnv),
    processing: loadProcessing(env),
    alerts: loadAlerts(env),
  };
}

const LOOPBACK = new Set(['localhost', '127.0.0.1', '[::1]']);

/** Neon's pooled and direct hosts reach the same database. */
function databaseIdentity(url: string): string {
  const { hostname, port, pathname } = new URL(url);
  const host = hostname.toLowerCase().replace('-pooler.', '.');
  const name = LOOPBACK.has(host) ? 'localhost' : host;
  return `${name}:${port || '5432'}${pathname}`;
}

/** Tests may change only the test database, never the one in DATABASE_URL (ADR-0011). */
export function assertSafeTestDatabase(env: Env): string {
  const testUrl = requireVar(env, 'TEST_DATABASE_URL');
  if (env.DATABASE_URL && databaseIdentity(env.DATABASE_URL) === databaseIdentity(testUrl)) {
    throw new Error('TEST_DATABASE_URL points to the same database as DATABASE_URL');
  }
  return testUrl;
}

/**
 * Migrations need a direct connection. Neon provides one in DATABASE_URL_UNPOOLED; it is used
 * only when it reaches the same database as DATABASE_URL.
 */
export function migrationUrl(env: Env): string {
  const url = env.DATABASE_URL ?? '';
  const direct = env.DATABASE_URL_UNPOOLED;
  return url && direct && databaseIdentity(direct) === databaseIdentity(url) ? direct : url;
}
