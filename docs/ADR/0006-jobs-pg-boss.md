# ADR-0006: Postgres-backed job queue; separate worker and scheduler processes

- Status: Accepted
- Date: 2026-12-15

## Decision
- Use pg-boss on the same PostgreSQL, so there is no Redis to run.
- The scheduler process enqueues work; worker processes consume it. The HTTP process never runs jobs.
- Every job is idempotent and has a retry policy.

## Consequences
- Simple operations for v1.
- If volume grows a lot, the queue can move to a dedicated database without changing job code.
