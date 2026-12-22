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
/** Submitted GitHub reviews (independent reviewers post their verdict here). */
export const prReviews = (slug, pr) =>
  lines(
    run('gh', [
      'api',
      '--paginate',
      `repos/${slug}/pulls/${pr}/reviews`,
      '--jq',
      '.[] | {id,body,html_url,submitted_at,commit_id,state} | tojson',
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

// Merge-effect and mergeability evidence. Each returns null when GitHub cannot be read: unknown blocks a merge.
const tryJson = (f) => {
  try {
    return f();
  } catch {
    return null;
  }
};
export const unresolvedThreads = (slug, pr) =>
  tryJson(() => {
    const [owner, name] = slug.split('/');
    const q = `query($o:String!,$n:String!,$p:Int!){repository(owner:$o,name:$n){pullRequest(number:$p){reviewThreads(first:100){nodes{isResolved}}}}}`;
    const j = JSON.parse(
      run('gh', [
        'api',
        'graphql',
        '-f',
        `query=${q}`,
        '-F',
        `o=${owner}`,
        '-F',
        `n=${name}`,
        '-F',
        `p=${pr}`,
      ]),
    );
    return j.data.repository.pullRequest.reviewThreads.nodes.filter((t) => !t.isResolved).length;
  });
export const requiredContexts = (slug, branch) =>
  tryJson(() =>
    lines(
      run('gh', [
        'api',
        `repos/${slug}/rules/branches/${branch}`,
        '--jq',
        '.[] | select(.type=="required_status_checks") | .parameters.required_status_checks[].context | tojson',
      ]),
    ),
  );
export const hooks = (slug) =>
  tryJson(() => JSON.parse(run('gh', ['api', `repos/${slug}/hooks`])).filter((h) => h.active));
export const deployments = (slug, branch) =>
  tryJson(() =>
    JSON.parse(run('gh', ['api', `repos/${slug}/deployments?ref=${branch}&per_page=5`])),
  );
export const workflows = (slug, branch) =>
  tryJson(() => {
    const dir = JSON.parse(
      run('gh', ['api', `repos/${slug}/contents/.github/workflows?ref=${branch}`]),
    );
    return dir
      .filter((f) => /\.ya?ml$/.test(f.name))
      .map((f) => ({
        path: f.path,
        content: run('gh', [
          'api',
          `repos/${slug}/contents/${f.path}?ref=${branch}`,
          '-H',
          'Accept: application/vnd.github.raw',
        ]),
      }));
  });
