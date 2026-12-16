// Thin gh wrappers shared by the review and gate CLIs. Each returns plain JSON.
import { spawnSync } from 'node:child_process';

export const run = (cmd, args, input) => {
  const r = spawnSync(cmd, args, { encoding: 'utf8', maxBuffer: 256 * 1024 * 1024, input });
  if (r.status !== 0)
    throw new Error(
      `${cmd} ${args.slice(0, 4).join(' ')} failed: ${(r.stderr || '').slice(0, 300)}`,
    );
  return r.stdout;
};
const lines = (out) =>
  out
    .split('\n')
    .filter(Boolean)
    .map((l) => JSON.parse(l));

export const repoSlug = () =>
  JSON.parse(run('gh', ['repo', 'view', '--json', 'nameWithOwner'])).nameWithOwner;
export const login = () => run('gh', ['api', 'user', '--jq', '.login']).trim();
export const prView = (pr, fields) =>
  JSON.parse(run('gh', ['pr', 'view', String(pr), '--json', fields]));

/** Check runs attached to exactly this commit, each carrying its head_sha. */
export const checkRuns = (slug, sha) =>
  lines(
    run('gh', [
      'api',
      '--paginate',
      `repos/${slug}/commits/${sha}/check-runs`,
      '--jq',
      '.check_runs[] | {name,status,conclusion,head_sha} | tojson',
    ]),
  );
export const prComments = (slug, pr) =>
  lines(
    run('gh', [
      'api',
      '--paginate',
      `repos/${slug}/issues/${pr}/comments`,
      '--jq',
      '.[] | {body,user:{login:.user.login},html_url,created_at} | tojson',
    ]),
  );
export const prFiles = (slug, pr) =>
  lines(
    run('gh', [
      'api',
      '--paginate',
      `repos/${slug}/pulls/${pr}/files`,
      '--jq',
      '.[] | {filename,previous_filename} | tojson',
    ]),
  ).flatMap((f) => [f.filename, f.previous_filename].filter(Boolean));
