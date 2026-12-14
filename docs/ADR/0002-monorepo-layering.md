# ADR-0002: Monorepo layout and layering

- Status: Accepted
- Date: 2026-12-15

## Decision
- **Layout:** `apps/api` (core/shared/modules), `apps/web`, `config/`, `eval/`, `scripts/`, `tests/fixtures/`, `docs/`.
- **Layers:** controller → service → repository → Prisma. Modules interact through exported services or events, never through each other's repositories.
- **City-specific values** (sources, areas, audiences, copy) live in `config/`, so a second city is a configuration change.

## Consequences
Adding a city or a source does not require new modules.
