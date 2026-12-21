# Feature007 — Health Monitoring and Alerts

- **Status:** Complete
- **Last Updated:** 2026-12-22
- **Depends on:** Feature001–005

## 1. Summary
Government sites break without warning, and some notices expire daily. This feature watches sources, the pipeline and the editor's routine. It raises alerts by email and, optionally, Telegram, and shows a health dashboard so nothing fails silently.

## 2. Scope
**In:**
- HealthAlert model
- periodic checks
- notification channels
- dashboard API and UI
- acknowledgement

**Out:** infrastructure monitoring (CPU, disk). Use the hosting provider's tools.

## 3. Data model
**HealthAlert** (mutable)

| Field | Type | Notes |
|---|---|---|
| kind | enum | see section 4 |
| severity | enum `warning`, `critical` | |
| sourceId | uuid? | |
| message | string | |
| details | json | |
| firstSeenAt | datetime | |
| lastSeenAt | datetime | |
| occurrences | int | |
| status | enum `open`, `acknowledged`, `resolved` | |
| acknowledgedBy? / acknowledgedAt? | | |
| resolvedAt? | datetime | |

Unique open alert per (kind, sourceId): repeats increment `occurrences`; they do not create new rows.

## 4. Checks (job `monitoring.check`, every 15 min; thresholds in config)
| Kind | Rule | Severity |
|---|---|---|
| `source_failing` | 3 consecutive failed runs | warning |
| `source_tls` | any `errorKind=tls` | critical |
| `source_blocked` | any `errorKind=blocked` (captcha/login appeared) | critical |
| `source_stale` | no new item for longer than `expectedMaxGapHours` | warning |
| `expiring_source_missed` | the daily UPSSSC/UPPSC run did not succeed today by 10:00 IST (their notices expire) | critical |
| `queue_backlog` | pending jobs > threshold for 30 min | warning |
| `ai_failures` | >20% of extractions `failed` in the last 6 h | warning |
| `review_backlog` | `fast`-lane records waiting >2 h, or any record waiting >3 days | warning |
| `checklist_missed` | a city's morning checklist not completed by 11:00 IST | warning |
| `deadline_soon_unpublished` | a draft record with `lastDate` within 3 days still unpublished | warning |

An alert auto-resolves when its condition clears.

## 5. Notifications
- **Channels:** email (SMTP; `ALERT_EMAIL_TO`) and an optional Telegram bot (`ALERT_TELEGRAM_TOKEN`, `ALERT_TELEGRAM_CHAT_ID`).
- **What gets sent:** a notification on open and on severity escalation; a once-daily summary at 08:00 IST of everything still open.
- **Spam guard:** at most 1 notification per alert per 6 h.
- Messages carry no secrets and no personal data.

## 6. Endpoints
| Method | Path | Auth | Min role | Description |
|---|---|---|---|---|
| GET | /api/v1/admin/health/summary | Required | viewer | Counts by status; per-source health; queue depth; review backlog |
| GET | /api/v1/admin/health/alerts | Required | viewer | Filter by status, kind, source |
| POST | /api/v1/admin/health/alerts/:id/ack | Required | editor | Acknowledge |
| POST | /api/v1/admin/health/test-notification | Required | admin | Send a test message to the configured channels |

## 7. Events
- Listens for `collection.source.unavailable` and `collection.fetchRun.failed` (fast path).
- Emits:
  - `monitoring.alert.opened`
  - `monitoring.alert.resolved`

## 8. Frontend
`/admin/health` has:
- a city filter (limited to the user's cities)
- summary tiles (open critical, open warning, queue depth, fast-lane wait)
- a source health table (status, last success, last new item, failures)
- an alert list with acknowledge

The admin nav shows a red dot while a critical alert is open.

## 9. Acceptance criteria
- [x] A simulated source failing 3 times opens exactly one `source_failing` alert, and a notification is sent once.
- [x] A TLS or blocked error opens a critical alert on the next check or immediately through the event listener.
- [x] Missing the daily UPSSSC/UPPSC run by 10:00 IST opens `expiring_source_missed`.
- [x] Alerts auto-resolve when the condition clears, and repeat occurrences increment the counter instead of duplicating.
- [x] Notification rate limit: at most 1 per alert per 6 h (fake-clock test).
- [x] The test-notification endpoint works for email, and for Telegram when configured. (Tested with fake channels; no real message has been sent.)
- [x] The dashboard shows correct counts (e2e with seeded data).

## 10. Tests required
- Unit: each check rule (table-driven), dedupe/auto-resolve, rate limiting.
- Integration: an event-driven alert.
- E2E: endpoints and the role matrix.
