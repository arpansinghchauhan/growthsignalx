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

export function evaluateFiles(
  paths,
  { allowMigrations = false, allowDeploymentEffect = false } = {},
) {
  const protectedHits = paths.filter((p) => matches(PROTECTED_PATHS, p));
  const deploymentHits = paths.filter((p) => matches(DEPLOYMENT_PATHS, p));
  const migrationHits = paths.filter((p) => matches(MIGRATION_PATHS, p));
  const reasons = [];
  if (protectedHits.length)
    reasons.push(
      `protected infrastructure or governance files: ${protectedHits.slice(0, 5).join(', ')}`,
    );
  if (deploymentHits.length && !allowDeploymentEffect)
    reasons.push(`deployment-affecting files: ${deploymentHits.slice(0, 5).join(', ')}`);
  if (migrationHits.length && !allowMigrations)
    reasons.push(
      `database migration (not authorized for this batch): ${migrationHits.slice(0, 3).join(', ')}`,
    );
  return { ok: reasons.length === 0, reasons, protectedHits, deploymentHits, migrationHits };
}
