# GSX-87 — Independent render-to-triage integration verification

- Feature: Feature004
- Jira: GSX-87
- PR: pending
- Status: in-review
- Date: 2026-12-22

## Implementation summary

Verification only; no application code changed. Two test additions:

- `apps/api/src/modules/processing/tests/html-renderer.chromium.spec.ts`: the existing counting-server case was run unchanged; a second case renders a page with every other fetch vector and also counts TCP connections; a third case (`it.failing`) pins the one defect found.
- `apps/api/test/triage-duplicate.int-spec.ts`: real PostgreSQL (test database), real pg-boss and `QueueService`, the real `DocumentRenderedListener`, `TriageService`, `ExtractService` and repositories, a counting `MockAiClient` and stubbed page storage. Synthetic rows only.

## Verification and tests

Base commit `87918e3` (main); the branch head is the PR head. Commands:

```
# Chromium (needs: pnpm exec playwright install chromium)
RUN_CHROMIUM_TESTS=1 pnpm --filter ./apps/api exec jest src/modules/processing/tests/html-renderer.chromium.spec.ts
# Duplicate event (needs a disposable PostgreSQL with migrations applied; DATABASE_URL, DATABASE_URL_UNPOOLED and TEST_DATABASE_URL set, the last to a different database)
pnpm --filter ./apps/api run build
pnpm --filter ./apps/api exec jest -c jest.integration.config.js --runInBand test/triage-duplicate.int-spec.ts
```

Results (local, PostgreSQL 18 on a throwaway data directory, Chromium 1259):

- Existing case: passes. No request for img, stylesheet or meta refresh.
- Extra vectors (icon, preload, modulepreload, dns-prefetch, preconnect, srcset, picture, video and audio, object, embed, iframe, CSS `@import` and `url()`, body background, input image, script src): no HTTP request and no TCP connection. Passes.
- **Defect:** `<link rel="prefetch">` reaches the origin (the counting server saw `/prefetch.html`). Raised as GSX-89; the case is an `it.failing` until it is fixed.
- Duplicate event, four concurrent events for one item: 1 triage job, 1 extract job, 1 triage model call, 1 extract model call, 1 record, status `linked`.
- The same event twice more after completion: 0 model calls, 0 new records.
- An already-triaged item still waiting, three concurrent events: 0 triage model calls, 1 extract call, 1 record linked.
- Mutation check: with the `triageLabel !== null` guard disabled in the compiled `dist/` copy only, the spec failed (`triageDelta` 1 instead of 0); `dist/` was restored afterwards.

Lint, typecheck and format clean; full-suite numbers in the PR. Integration specs are not part of `pnpm test`.

## Independent review

See the PR's `REVIEW-RECORD` comment.

## Decisions and deviations

Decisions:
- The `prefetch` correction is not made here (the story verifies; the issue says to route corrections to Development). GSX-89 holds it.
- `it.failing` keeps the defect visible without a red gated test.

Deviations: none. No paid API, real personal data, persistent database, deployment or protected policy change; the throwaway PostgreSQL was local and stopped afterwards.

## Unresolved findings

- GSX-89: `rel=prefetch` request is not blocked.
- Duplicate emission of `IntakeItemTriagedEvent` for an already-triaged item is possible (it has no listener today); not tested.

## Dependencies and follow-ups

GSX-89. Evidence linked back to GSX-85 (its report left triage idempotency for a twice-emitted event unchanged).

## Execution metrics

Not recorded
