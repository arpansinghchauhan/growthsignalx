import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { requireVar } from '../core/config/app-config';
import { findRepoRoot, readEnv } from '../core/config/env';
import { ReachabilityProbe } from '../modules/collection/reach/reach';
import { renderReachability } from '../modules/collection/reach/report';
import { loadSourceConfigs } from '../modules/collection/services/source-config';

/** `pnpm reach` (Feature003 §7): probes every adapter's entry URL and writes docs/REACHABILITY.md. */
async function main(): Promise<void> {
  const env = readEnv();
  const root = findRepoRoot();
  // Real sites get a real identity (ADR-0004): no placeholder, whatever NODE_ENV says.
  const botName = requireVar(env, 'BRAND_NAME').trim();
  const botContactUrl = requireVar(env, 'BOT_CONTACT_URL').trim();
  if (!URL.canParse(botContactUrl)) throw new Error('BOT_CONTACT_URL must be a URL');
  const sources = loadSourceConfigs(join(root, 'config'));
  const probe = new ReachabilityProbe({ botName, botContactUrl });
  const rows = await probe.probeAll(sources);
  const text = renderReachability({
    date: new Date().toISOString().slice(0, 10),
    userAgent: `${botName}-bot/1.0 (+${botContactUrl})`,
    rows,
    sources,
  });
  const target = join(root, 'docs', 'REACHABILITY.md');
  writeFileSync(target, text, 'utf8');
  process.stdout.write(`Wrote ${target} (${rows.length} URLs)\n`);
}

main().catch((error: unknown) => {
  process.stderr.write(`${error instanceof Error ? error.stack : String(error)}\n`);
  process.exit(1);
});
