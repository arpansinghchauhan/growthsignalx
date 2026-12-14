# ADR-0013: PostgreSQL 18, and Node 24 before production

- Status: Accepted
- Date: 2026-12-15
- Supersedes: "PostgreSQL 16" in ADR-0001

## Context
The Neon dev project runs PostgreSQL 18, while the spec and CI used 16, so tests ran on a different version from development. Node 22 reaches end of life in April 2027.

## Decision
- PostgreSQL 18 in development, tests, CI and production.
- Node 22 stays for development for now. CI, the `engines` field and the server move to Node 24 LTS before the production deploy (GSX-49).
