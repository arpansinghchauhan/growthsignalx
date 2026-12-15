# ADR-0001: Tech stack — TypeScript monorepo (NestJS + Prisma + Next.js)

- Status: Accepted (PostgreSQL version superseded by ADR-0013)
- Date: 2026-12-15

## Context
The owner builds with Claude Code through a reusable `docs/Implement.md` workflow and has proven conventions on NestJS + Prisma. Everything the product needs exists in TypeScript:
- Playwright for scraping
- mupdf (WASM) for rendering PDF pages
- the Anthropic TypeScript SDK
- pg-boss for a Postgres job queue
- Next.js for a server-rendered Hindi site

## Decision
- **Language:** TypeScript (strict) everywhere.
- **Monorepo:** pnpm workspaces.
- **API, worker, scheduler:** NestJS in `apps/api`, with three entrypoints.
- **Data:** Prisma ORM on PostgreSQL 16.
- **Job queue:** pg-boss, Postgres-backed (ADR-0006).
- **Frontend:** Next.js (App Router) in `apps/web`, with Tailwind CSS. Design tokens are mapped into the Tailwind theme from a single tokens file.
- **Tests:** Jest (api), Vitest + Testing Library (web), Playwright (e2e).
- **Lint and format:** ESLint + Prettier.

Exact versions are pinned in Feature001.

## Consequences
- One language and one toolchain, which fits the existing Implement.md workflow.
- The Python scraping ecosystem is not used; Playwright and HTML parsing in Node cover all tested sources.
