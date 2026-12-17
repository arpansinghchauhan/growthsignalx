# GSX-81 — Collection wiring: scheduler enqueues fetch jobs, admin sources endpoints and page, Playwright helper

- Feature: Feature003
- Jira: GSX-81
- PR: pending (linked in the Jira comment)
- Status: in-review
- Date: 2026-12-17

## Implementation summary

- **Scheduler:** `CollectionSchedulerModule` (scheduler process) reads each active, scheduled source and enqueues `collection.fetch` when its IST cron fires (`services/cron.ts`, `collection-scheduler.service.ts`). The idempotency key (`source + IST hour`) makes restarts and a second scheduler harmless. `FetchJobProducer` is the sending side of the job so the scheduler and api do not load the fetching stack.
- **Admin endpoints** (`CollectionAdminModule`, api only): `GET /admin/sources`, `GET/PATCH /admin/sources/:key`, `POST /admin/sources/:key/run`, `GET /admin/sources/:key/runs`, `GET /admin/documents/:id` with the roles, city limits and audit rows of Feature003 §8. Error codes `SOURCE_NOT_FOUND`, `SOURCE_MANUAL_ONLY`, `SOURCE_UNAVAILABLE_TLS` plus `SOURCE_PAUSED` and `DOCUMENT_NOT_FOUND`.
- **Page:** `/admin/sources` (`sources-table.tsx`): key, name, tier, priority, status badge, last success, last new item, failures, Run now and Pause/Resume (buttons follow the role); nav link; Hindi and English strings.
- **Playwright helper:** `BrowserTransport` (one Chromium per worker, lazy) passed to `PoliteHttpClient` as `renderTransport`; `needsJs` sources load pages through it with the same gap, robots.txt, retries and captcha/login detection.

Spec coverage: Feature003 §5 (scheduler and Playwright helper), §8 all six endpoints, §10 the page, all met. Section 11 had every criterion ticked already; the status is now Complete.

## Verification and tests

- Unit: 793 api tests in 63 suites and 10 web test files pass, with coverage thresholds. New: cron 12, scheduler 9, browser transport 7, render routing 5, admin HTTP 25 (role matrix, city scope, audit rows, error codes), web `admin-sources.test.tsx` 10.
- Integration: `entrypoints` (api and scheduler boot with the new modules) passes against the Neon test branch.
- Lint, typecheck and prettier are clean. The only lint/format complaint is an untracked `apps/api/src/shared/utils/zz.spec.ts` that was in the working tree before this run; it was left untouched and is not part of the change.

## Independent review

See the PR review record comment.

## Decisions and deviations

Decisions:
- `SOURCE_UNAVAILABLE_TLS` (the spec names it without a trigger): a manual run on an `unavailable` source whose last run failed TLS is refused until an admin resumes it. Other unavailable sources can be run by hand (that is how they return to `active`).
- `SOURCE_PAUSED` (409) is new: without it a run on a paused source would answer 202 and then be skipped by the worker.
- Only `active` sources are scheduled. The scheduler ticks every 15 s and makes up at most 10 missed minutes.
- PATCH changes `status` (`active`/`paused`) and `notes` only; resuming resets `consecutiveFailures`.
- A document of a soft-deleted source answers `DOCUMENT_NOT_FOUND`.

Deviations: none. Tiers beyond the spec: none.

## Unresolved findings

- `notes` edited in the admin are replaced by the next config sync when the YAML has other notes; keeping them needs a new column (a migration, never autonomous). Recorded in ARCHITECTURE gotchas.
- No v1 source needs the browser, so `BrowserTransport` has only unit tests with a mocked Playwright; it has not driven a real Chromium.
- The admin page has component tests with a stubbed API but no Playwright e2e flow.

## Dependencies and follow-ups

None blocking. Follow-ups are in the Jira comment, no new issues created.

## Execution metrics

`Not recorded` until `node scripts/reports/enrich.mjs` fills it from telemetry (only sessions that ran on this ticket's branch are attributed).
