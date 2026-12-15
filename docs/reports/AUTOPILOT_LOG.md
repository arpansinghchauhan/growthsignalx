# Autopilot implementation log

One entry per ticket, newest at the bottom (docs/AUTOPILOT.md §3a).

### GSX-10 — Monorepo scaffold  (2026-12-15, PR #1, merged)
- **Built:** pnpm workspace; api, worker and scheduler processes; Next.js skeleton; storage with `local` and `s3` drivers; CI
- **Spec coverage:** Feature001 §§3–6 for this issue's scope; open items in `docs/features/Feature001_IMPLEMENTATION_STATUS.md`
- **Decisions I made:** none in this autopilot run (built earlier in an interactive session; see ADR-0012)
- **Deviations from the spec or ADRs:** NestJS 11 and TypeScript 5.9 (ADR-0012)
- **Tests:** counts in the PR; CI green
- **Independent review:** APPROVE; non-blocking findings moved to GSX-59
- **Owner to check:** `neon.ts` exempts the `test` branch from the 7-day expiry
- **Follow-ups created:** GSX-59

### GSX-57 — Scaffold follow-ups  (2026-12-15, PR #2, merged)
- **Built:** PostgreSQL 18 in CI and spec; GSX git naming; signed dev file route for local storage
- **Spec coverage:** all four items of the issue (Node 24 recorded only, for GSX-49)
- **Decisions I made:** none in this autopilot run (built earlier)
- **Deviations from the spec or ADRs:** changes ENGINEERING_STANDARDS §14 and adds ADR-0013, as the issue asked
- **Tests:** counts in the PR; CI green
- **Independent review:** APPROVE; non-blocking findings moved to GSX-59
- **Owner to check:** autopilot merged a PR that changes ENGINEERING_STANDARDS and ADRs (the rules say to propose such changes); confirm this was wanted
- **Follow-ups created:** GSX-59

### GSX-11 — API core  (2026-12-15, PR #3, merged)
- **Built:** boot validation; response and error envelopes; request id and JSON logs; BaseRepository; health endpoint
- **Spec coverage:** this issue's Feature001 acceptance criteria
- **Decisions I made:** none in this autopilot run (built earlier)
- **Deviations from the spec or ADRs:** none
- **Tests:** api 102, web 3, integration 4; CI green
- **Independent review:** APPROVE; non-blocking findings moved to GSX-59
- **Owner to check:** `BaseRepository.softDelete` with an undefined id would delete every live row; nothing calls it yet (first item of GSX-59)
- **Follow-ups created:** GSX-59

### GSX-58 — Health answers 503 when a dependency is down  (2026-12-15, PR #4, merged)
- **Built:** `GET /api/v1/health` answers 503 when the database or queue check fails, 200 when both are ok
- **Spec coverage:** Feature001 §9 health criterion, including the 503 case
- **Decisions I made:** "same envelope body" means the body is left exactly as it was, so a 503 still says `success: true`, `message: "OK"`; monitors read the status code
- **Deviations from the spec or ADRs:** none (Feature001 and API_SPEC updated as the issue asked)
- **Tests:** api 103, web 3, integration 4; health module 100% covered; CI green
- **Independent review:** APPROVE; added the suggested status assertion to the integration test and fixed one sentence; "success: true on 503" kept as decided above
- **Owner to check:** whether a 503 body saying `success: true` is what you want
- **Follow-ups created:** none
