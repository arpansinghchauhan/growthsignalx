# GSX-82 — Collector hardening: SSRF guard, streamed size cap, atomic run recording, robots refusal per item

- Feature: Feature003
- Jira: GSX-82
- PR: pending (linked in the Jira comment)
- Status: in-review
- Date: 2026-12-17

## Implementation summary

- **SSRF guard (1):** `http/address-guard.ts` plus a guarded socket `lookup` in the new `node:http(s)` transport. Loopback, private, link-local (cloud metadata), CGNAT, multicast, reserved and documentation ranges, and IPv4-mapped/NAT64 IPv6 forms, are refused after DNS resolution on every hop; IP literals in a URL are judged before connecting. The polite client also refuses https→http redirects (page and robots.txt).
- **Streamed byte cap (2):** the body is read as a stream and the request is destroyed at `maxBytes`; compressed bodies (gzip, deflate, br) are counted after decompression, so a zip bomb cannot pass.
- **Atomic recording (3):** `SourceRepository.recordRun(outcome, run)` creates the FetchRun and updates the counters in one transaction. The failure count is incremented in SQL and the `unavailable` decision uses the returned value. `FetchService` no longer takes `FetchRunRepository`.
- **Robots per item (4):** `FetchError.robotsRefused`; such an error skips that item, the run continues, and the source is not marked unavailable at once (all items refused still fails the run, counted toward the 3-failure limit).
- **Per-host gap (5):** documented in `host-gate.ts` and ARCHITECTURE (run one fetch worker or add a shared lock first).
- **Tests (6):** real-stack tests for byte cap (declared, streamed, compressed), connect and total timeout, a non-TLS server on an https URL, and the SSRF refusals.
- **EPROTO (7):** EPROTO and `ERR_SSL_*` are now `network` errors and are retried; only certificate verdicts stay `tls`.

Spec coverage: Feature003 §5 (collection) and ADR-0004; hardening items 1–7 of the ticket met except the optional "restrict to the source's hosts".

## Verification and tests

API unit suite: 65 suites, 842 tests pass (new: `address-guard.spec.ts`, `transport.spec.ts`, additions to `polite-http-client.spec.ts` and `fetch.service.spec.ts`). ESLint, Prettier and `tsc --noEmit` clean. The database integration test `test/fetch.int-spec.ts` was adapted (constructor change) but not run here (no test database in this run).

## Independent review

See the PR review record (comment starting `REVIEW-RECORD`).

## Decisions and deviations

Decisions: `network` (not `blocked`) for SSRF and downgrade refusals, so they do not instantly mark a source unavailable; a mixed DNS answer (public and private) is refused whole; no new error kind (the enum is a database type and migrations are never autonomous), hence the `robotsRefused` flag.

Deviations: none.

## Unresolved findings

- Restricting fetches to the source's own hosts is not done: gov sites legitimately redirect between hosts; propose as an owner decision.
- `BrowserTransport` (Chromium, `needsJs` sources) follows redirects itself and does not apply the address guard; no v1 source uses it.
- `test/fetch.int-spec.ts` should be run against the test database by the owner or CI.

## Dependencies and follow-ups

Blocked by none. Follow-ups: the two points above.

## Execution metrics

`Not recorded`
