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

## Consequences
- A developer needs only Node, pnpm, Git and a database URL.
- Tests must not depend on S3-specific behaviour; the s3 driver is tested with a mock.
- Tests reset only the test database, never `DATABASE_URL`.
