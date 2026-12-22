# GSX-39 — Health checks, alerts, notifications and health dashboard

- Feature: Feature007
- Jira: GSX-39
- PR: #45
- Status: needs-owner
- Date: 2026-12-22

## Implementation summary

- `modules/monitoring`: the ten checks of §4, alert open/repeat/auto-resolve, immediate source alerts from collection events, email and Telegram notifications, daily 08:00 IST summary.
- Jobs `monitoring.check` (every 15 min) and `monitoring.summary`; thresholds in `config/shared/monitoring.yaml`.
- `GET /admin/health/summary`, `GET /admin/health/alerts`, `POST …/:id/ack`, `POST /admin/health/test-notification`.
- Admin page `/admin/health` and a red dot in the nav while a critical alert is unresolved.
- New dependency: `nodemailer` 10.6.7 (MIT-0) for SMTP. No migration (schema from PR #41), no new environment variable.

Spec coverage: Feature007 §§3-8 and every criterion of §9, with fake channels for notifications.

## Verification and tests

Unit and HTTP tests in `modules/monitoring/tests`, database test `test/monitoring.int-spec.ts` (throwaway PostgreSQL 18), web `tests/admin-health.test.tsx`. Full-suite numbers and CI: see the PR.

## Independent review

See the PR's `REVIEW-RECORD` comment.

## Decisions and deviations

Decisions:

- Notification state lives in `HealthAlert.details`, so no migration was needed.
- "One per 6 h" applies to open and escalation messages; the daily summary is a separate message. A failed send is retried at the next check.
- Expiring sources are judged on yesterday until 10:00 IST; the checklist alert is neither opened nor resolved before 11:00 while lines are unticked.
- System alerts are one per kind, so cities are listed in one `checklist_missed` alert.
- "Critical" counts and the red dot include acknowledged alerts until they resolve.
- The queue backlog counts jobs due for 30 minutes that no worker has taken.

Deviations: none.

## Unresolved findings

- No real message has been sent: set `SMTP_URL` and `ALERT_EMAIL_TO` (and the Telegram pair), then use the test-notification endpoint.
- `test/pii.int-spec.ts` failed once on a fresh database and passed on rerun; it does not use this code.

## Dependencies and follow-ups

Blocks GSX-66. Follow-ups: none created.

## Execution metrics

Not recorded
