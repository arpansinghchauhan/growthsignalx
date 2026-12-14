# GrowthSignalX

One system that collects official city information (schemes, opportunities, deadlines, development, land use, civic notices), verifies every fact against the source, and publishes it as **two editions** (ADR-0010):

- **जानकार बनो (Jaankar Bano)** — Hindi-first, for working people. `jaankarbano.com`
- **GrowthSignal X** — English-first, for residents, owners and businesses tracking how the city grows. `growthsignalx.com`

Multi-city by design (ADR-0009), launching in **Kanpur**. An XFoundry product.

## How this repo is built
Features are implemented one at a time with Claude Code:

> Execute docs/Implement.md for docs/features/Feature001.md

| Doc | Purpose |
|---|---|
| [docs/Implement.md](docs/Implement.md) | Reusable implementation workflow (stack-agnostic) |
| [docs/features/Feature001.md](docs/features/Feature001.md) | Vision, rules, **tech stack, commands, repo structure** |
| [ENGINEERING_STANDARDS.md](ENGINEERING_STANDARDS.md) | Binding engineering rules |
| [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) | Components, lifecycles, living conventions |
| [docs/DATA_MODEL.md](docs/DATA_MODEL.md) / [docs/API_SPEC.md](docs/API_SPEC.md) | Models and endpoints (planned → implemented) |
| [docs/ADR/](docs/ADR/) | Architecture decisions |
| [docs/ROADMAP.md](docs/ROADMAP.md) / [docs/status/status.md](docs/status/status.md) | Plan and progress |

## Setup and run
Needs Node 22.20+, pnpm 12 and a Postgres URL. No Docker (ADR-0011).

```sh
cp .env.example .env   # fill DATABASE_URL and TEST_DATABASE_URL (Neon: see docs/ADR/0011)
pnpm install
pnpm db:migrate
pnpm dev               # web :3000, api :3001, worker, scheduler
```
Checks: `pnpm lint && pnpm typecheck && pnpm format:check && pnpm test && pnpm build`.
With a database: `pnpm test:integration`. Browser test: `pnpm --filter web exec playwright install chromium && pnpm test:e2e`.

Part of the XFoundry ecosystem: decision DL-009 and the project card are in [arpansinghchauhan/ecosystem](https://github.com/arpansinghchauhan/ecosystem) (`projects/local-updates-channel/`).
