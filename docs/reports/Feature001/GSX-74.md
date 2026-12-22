# GSX-74 — Follow-ups from the GSX-56 review

- Feature: Feature001
- Jira: GSX-74
- PR: pending
- Status: in-review
- Date: 2026-12-22

## Implementation summary

- Job timeout (item 1): `RetryPolicy.expireInSeconds` (optional) is sent to pg-boss when set; `BaseJob.handle(data, signal)` now gets an `AbortSignal` that fires when the attempt reaches that limit (900 s when unset), so a handler that listens stops before pg-boss starts a retry. The timer is cleared when the attempt ends. Existing jobs compile unchanged (a handler with one parameter is still valid) and keep the 15 minute behaviour; none sets a limit yet.
- English plural (item 3): `countdown.oneDayLeft` in `core/i18n` (hi and en), used by `LocaleFormatter.countdown`; `ui.deadline.leftOne` in the web catalogues, used by `deadlineLabel`.
- NODE_ENV default (item 2): not changed here, see decisions.

Spec coverage: Feature001 follow-ups only; no spec section changes.

## Verification and tests

New in `core/queue/jobs.spec.ts` (limit passed to the queue only when set; a fresh signal per attempt; the signal aborts at the limit and the failure is logged and retried), `translation.service.spec.ts` (en and hi one-day key), web `components.test.tsx` (1 day chip). Lint, typecheck and format clean; full-suite numbers in the PR.

## Independent review

See the PR's `REVIEW-RECORD` comment.

## Decisions and deviations

Decisions:
- NODE_ENV: defaulting to `production` would break every local run without `.env` (session secret, S3 storage are required there), so it stays `development` for now. The risk is a server started without it, which belongs to GSX-64 ("production config guard", HTTPS and production config); a comment is left on GSX-64.
- Aborting does not kill the handler: a handler that ignores the signal still overlaps. The signal is the contract; adopting it in `collection.fetch` (up to 15 minutes per run) is a separate change.

Deviations: none.

## Unresolved findings

- No job passes the signal on yet, so the overlap risk stays for `collection.fetch` until it does.

## Dependencies and follow-ups

None blocking. Item 2 handed to GSX-64.

## Execution metrics

Not recorded
