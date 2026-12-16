# GSX-19 — Polite fetcher and adapter framework

- Feature: Feature003
- Jira: GSX-19
- PR: #14 (the log recorded "#20"; the PR number above comes from the git history)
- Status: merged
- Date: 2026-12-17

## Implementation summary

`FetchRun` (append-only by trigger) and `Document` models + migration; `PoliteHttpClient` (per-host 3 s gate, robots.txt cached 24 h, redirects checked hop by hop, 3 retries with backoff for network/5xx only, TLS errors never retried and verification never switched off, captcha/login detection); `Adapter` contract and `AdapterRegistry`; `FetchService` (list → skip seen → fetch → archive → FetchRun → Source counters/status) and `ArchiveService` (content-addressed storage key, `collection.document.archived`); `collection.fetch` job consumed by the worker (`FetchingModule`); `config.collection` from `BRAND_NAME` / `BOT_CONTACT_URL`; unit tests run with non-local network connections blocked

Spec coverage: Feature003 §5 criteria for duplicates, TLS, blocked, gap/User-Agent, FetchRun/counters, storage path/sha256 and no live site are met; parsers, `listingExtra` for UPSSSC/UPPSC and `pnpm reach` belong to GSX-20/21/22 ([status](../features/Feature003_IMPLEMENTATION_STATUS.md))

## Verification and tests

api 497 unit (about 85 new), 15 integration (+1 on the real test database; it also caught that `FetchingModule` lacked `StorageModule`); lint, typecheck, format clean

## Independent review

pending

## Decisions and deviations

Decisions: archive is a step inside the fetch job, not a second queued job (job data must hold ids, not bytes); a robots.txt refusal is recorded as `blocked` (the enum has no `robots`); an unreadable robots.txt (5xx/network) means "do not crawl" for 15 minutes (RFC 9309), a missing one (4xx) allows everything; the gap counts from the end of the previous request; a TLS error on robots.txt is `tls`; an item already stored under its URL is skipped without a fetch unless the adapter marks it `refetch` (the spec's "same URL and sha256" cannot be checked without fetching); one failed item does not fail a run that fetched others, but a run where every item fails does; `tls`/`blocked` stop the run at once and mark the source `unavailable`, other failures do so at the third in a row; scheduled runs skip an unavailable source and only a manual run can revive it; a manual run has its own idempotency key (`source:slot:manual`) so it is not swallowed by the scheduled run of that hour; at most 150 new items per run (pg-boss 15-minute attempt limit at 3 s per request); `FetchRun.jobId` is the pg-boss job id; a paused source is never changed by a run's status update; the bot identity is a placeholder in dev/test and required in production; `Crawl-delay` is not read; connect timeout is time-to-first-byte because `fetch` has no connect phase; Playwright helper left out (no v1 source needs JS)

Deviations: none in behaviour; scheduler enqueueing, admin endpoints and the sources page (Feature003 §8, §10) are not in this story's scope

## Unresolved findings

that a robots.txt `Disallow` should mark a source `unavailable`; the 150-item cap and the "skip a seen URL" rule for sources whose files change in place; that production needs `BRAND_NAME` and `BOT_CONTACT_URL` set

## Dependencies and follow-ups

see Jira (scheduler wiring, admin sources endpoints and page, Playwright helper)

## Execution metrics

Measured from local Claude Code transcripts, attributed by git branch or ticket mention (a slice can include side sessions):

| Sessions | Completed | Cut off by a limit | Main turns | Reviews | Output tokens | Cache write | Cache read | Subagent cache read |
|---:|---:|---:|---:|---:|---:|---:|---:|---:|
| 1 | 1 | 0 | 107 | 1 | 91k | 262k | 20.3M | 450k |

Token counts are measured. They are not charges and not subscription quota.

_Migrated from the former AUTOPILOT_LOG.md (kept in `archive/`). Wording is the original; only the layout changed._
