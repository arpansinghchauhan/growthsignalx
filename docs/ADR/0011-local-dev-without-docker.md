# ADR-0011: Local development without Docker

- Status: Accepted
- Date: 2026-12-15
- Supersedes: the docker-compose dev setup in Feature001 (postgres + minio)

## Context
The owner develops on Windows with Claude Code. Docker Desktop is heavy to run and is not needed to build or test this system.

## Decision
- **Database in dev and tests:** any Postgres reachable by `DATABASE_URL` / `TEST_DATABASE_URL`. Default: Neon free tier, with separate `dev` and `test` databases. Only test data goes there; production data stays in India (ADR-0008).
- **Files in dev and tests:** `StorageService` with a `local` driver (`STORAGE_LOCAL_DIR=.data/storage`, git-ignored). Production uses the `s3` driver. The code is identical; only `STORAGE_DRIVER` changes.
- **CI:** GitHub Actions runs Postgres as a service; no local Docker involved.
- **Production:** unchanged (ADR-0008). Deployment files are added in `deploy/` when we deploy.

## Neon setup (GSX-10, 2026-12-15)
- Project `dry-credit-69397119` (org `org-weathered-truth-55444791`), region `aws-ap-southeast-1`, PostgreSQL 18.
- `DATABASE_URL` is the default branch (Neon names it `production`; here it is the **dev** database). `TEST_DATABASE_URL` is the branch `test`, without expiry. Holds test data only.
- `neon.ts` (repo root) is the branch policy: other new branches expire after 7 days. `.neon` and `.env` are git-ignored.
- On a new machine: `neon login`, `neon link` to this project, then `neon env pull --file .env`. Set `TEST_DATABASE_URL` to the direct URL of the `test` branch (Neon console).
- `neon checkout <branch>` rewrites `DATABASE_URL` in `.env`; check out `production` again afterwards.

## Consequences
- A developer needs only Node, pnpm, Git and a database URL.
- Tests must not depend on S3-specific behaviour; the s3 driver is tested with a mock.
- Tests reset only the test database, never `DATABASE_URL`.
