# GSX-22 — Manual sources and `pnpm reach` reachability report

- Feature: Feature003
- Jira: GSX-22
- PR: #17
- Status: merged
- Date: 2026-12-16

## Implementation summary

`ReachabilityProbe` and `renderReachability` (`modules/collection/reach/`), the CLI `src/scripts/reach.ts`, `pnpm reach` (root and `apps/api`); the manual sources were already in `config/cities/kanpur/sources.yaml` (GSX-18) and are now listed in a second table of the report

Spec coverage: Feature003 §7 and the `pnpm reach` criterion in §11 met in code; the generated `docs/REACHABILITY.md` still needs a run from the India server ([status](../features/Feature003_IMPLEMENTATION_STATUS.md))

## Verification and tests

14 new; api collection suite 147 passing; typecheck, lint, prettier clean

## Independent review

APPROVE; non-blocking notes: a 3xx without Location shows as Reachable, a redirect to a non-http scheme gets a vague note, running off the India server overwrites the report with failures, the probe duplicates the client's robots/redirect logic (documented)

## Decisions and deviations

Decisions: the probe uses the transport, robots parser and block detection directly instead of `PoliteHttpClient`, so one row can show status, TLS, captcha and robots separately (the client throws on the first problem); extra URLs (RBI second feed) get their own row under the same key; the script requires `BRAND_NAME` and `BOT_CONTACT_URL` even in development, so a placeholder identity is never sent to a government site; response time excludes the 3 s wait between requests; the script is not run in CI

Deviations: none

## Unresolved findings

run `pnpm reach` on the India server (GSX-49) and commit `docs/REACHABILITY.md`; compare the result with the hand-written fixtures of GSX-20 and GSX-21

## Dependencies and follow-ups

none

## Execution metrics

Measured from local Claude Code transcripts, attributed by git branch or ticket mention (a slice can include side sessions):

| Sessions | Completed | Cut off by a limit | Main turns | Reviews | Output tokens | Cache write | Cache read | Subagent cache read |
|---:|---:|---:|---:|---:|---:|---:|---:|---:|
| 1 | 1 | 0 | 52 | 1 | 41k | 179k | 7.3M | 361k |

Token counts are measured. They are not charges and not subscription quota.

_Migrated from the former AUTOPILOT_LOG.md (kept in `archive/`). Wording is the original; only the layout changed._
