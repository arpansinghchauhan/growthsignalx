// What autopilot may never change on its own, and what changes a deployed system.
// Used by the merge gate; a PR that matches is left open for the owner (label needs-owner).

const re = (g) =>
  new RegExp(
    '^' +
      g
        .replace(/[.+^${}()|[\]\\]/g, '\\$&')
        .replace(/\*\*/g, '@@GLOB@@')
        .replace(/\*/g, '[^/]*')
        .replace(/@@GLOB@@/g, '.*') +
      '$',
  );

/** Autopilot infrastructure and governance: review, classifier, reporting, runner, rules. */
export const PROTECTED_PATHS = [
  'scripts/autopilot.ps1',
  'scripts/autopilot.config.json',
  'scripts/autopilot/**',
  'scripts/review/**',
  'scripts/reports/**',
  'scripts/usage/**',
  'scripts/test.mjs',
  'docs/AUTOPILOT.md',
  'docs/Implement.md',
  'docs/reports/_TEMPLATE.md',
  '.github/**',
  'CLAUDE.md',
  'ENGINEERING_STANDARDS.md',
  'docs/ADR/**',
  'eslint.config.mjs',
  '.prettierignore',
];

/** Paths whose change takes effect in a deployed environment when released. */
export const DEPLOYMENT_PATHS = [
  'Dockerfile',
  '**/Dockerfile',
  'docker-compose*.yml',
  'render.yaml',
  'vercel.json',
  'deploy/**',
  'infra/**',
  '.env.example',
  'apps/*/package.json',
  'package.json',
  'pnpm-workspace.yaml',
];

export const MIGRATION_PATHS = ['apps/*/prisma/migrations/**'];

const matches = (list, p) => list.some((g) => re(g).test(p));

/** Operational migrations are never autonomous: no grant flag can allow them. */
export function evaluateFiles(paths, { allowDeploymentEffect = false, excludedPaths = [] } = {}) {
  const protectedHits = paths.filter((p) => matches(PROTECTED_PATHS, p));
  const deploymentHits = paths.filter((p) => matches(DEPLOYMENT_PATHS, p));
  const migrationHits = paths.filter((p) => matches(MIGRATION_PATHS, p));
  const excludedHits = paths.filter((p) => matches(excludedPaths, p));
  const reasons = [];
  if (protectedHits.length)
    reasons.push(
      `protected infrastructure or governance files: ${protectedHits.slice(0, 5).join(', ')}`,
    );
  if (excludedHits.length)
    reasons.push(`paths excluded by the authorization: ${excludedHits.slice(0, 5).join(', ')}`);
  if (deploymentHits.length && !allowDeploymentEffect)
    reasons.push(`deployment-affecting files: ${deploymentHits.slice(0, 5).join(', ')}`);
  if (migrationHits.length)
    reasons.push(`database migration (never autonomous): ${migrationHits.slice(0, 3).join(', ')}`);
  return { ok: reasons.length === 0, reasons, protectedHits, deploymentHits, migrationHits };
}

const DEPLOY_WORKFLOW =
  /\b(deploy|release|publish|vercel|render|flyctl|docker\s+push|npm\s+publish|wrangler)\b/i;

/**
 * What actually happens when a PR lands on the base branch. A static file list cannot prove "no deployment":
 * an ordinary source change can auto-deploy. Needs current GitHub evidence; anything unknown blocks.
 * hooks / workflows ([{path, content}]) / deployments are null when they could not be read.
 */
export function evaluateEffects({ hooks, workflows, deployments, declared }) {
  const reasons = [];
  if (declared?.autoDeployOnMerge !== false)
    reasons.push('the grant does not declare deploymentBehavior.autoDeployOnMerge = false');
  if (!Array.isArray(hooks)) reasons.push('repository webhooks could not be read: effects unknown');
  else if (hooks.length)
    reasons.push(`${hooks.length} active repository webhook(s) could fire on merge`);
  if (!Array.isArray(workflows)) reasons.push('workflow files could not be read: effects unknown');
  else
    for (const w of workflows)
      if (DEPLOY_WORKFLOW.test(w.content))
        reasons.push(`workflow ${w.path} looks like a deploy or release`);
  if (!Array.isArray(deployments))
    reasons.push('deployment history could not be read: effects unknown');
  else if (deployments.length)
    reasons.push('the base branch already has deployments: a deploy integration may fire on merge');
  return { ok: reasons.length === 0, reasons };
}
