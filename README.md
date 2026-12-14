# सीधी सूचना (Seedhi Suchna)

A Hindi-first city information service for Uttar Pradesh cities, launching in **Kanpur**: schemes, opportunities, deadlines and civic updates, each one from an official source and checked by an editor. Multi-city by design (ADR-0009).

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

Setup and run instructions will be added by Feature001.
