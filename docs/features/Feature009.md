# Feature009 — Deployment and Operations

- **Status:** Planned (v1, launch-critical)
- **Last Updated:** 2026-12-15
- **Depends on:** Feature001 (build, config, health), Feature007 (alerts); owner tasks GSX-49 (India server) and GSX-50 (DNS)
- **Decision records:** ADR-0008 (hosting in India), ADR-0011, ADR-0013

## 1. Summary
Puts both sites and the admin online from the India server, safely and repeatably: a production build, a deploy pipeline from GitHub, HTTPS behind Cloudflare, migrations on deploy, secrets outside the repo, daily backups with a tested restore, uptime monitoring and privacy-friendly analytics per site.

## 2. Scope
**In:**
- production build of api, worker, scheduler and web (Node 24, ADR-0013)
- process management on the server (containers or systemd units; one choice, recorded in an ADR)
- deploy pipeline: GitHub Actions deploys `main` after CI passes, using a server deploy key; manual "deploy" button also available
- database migrations on deploy, with a pre-deploy backup
- reverse proxy with HTTPS for `jaankarbano.com`, `jaankarbano.in`, `growthsignalx.com`, `growthsignalx.in`, `ops.xfoundry.co.in`, with Cloudflare in front (proxy on, "Full (strict)" TLS)
- production secrets: an `.env` on the server only (mode 600), documented in `deploy/README.md`; never in the repo or CI logs
- daily database backups (pg_dump, 14 daily + 8 weekly kept), stored off the server (S3 in India); a monthly restore test script
- object storage: S3 bucket in an Indian region for production (`STORAGE_DRIVER=s3`)
- uptime monitoring of `/api/v1/health` (503 = down) and both home pages every minute, alerting by email/Telegram through Feature007 channels or an external monitor
- analytics: privacy-friendly, cookie-free page analytics with **one property per site** (self-hosted Umami or Plausible; no Google Analytics); no personal data, IPs not stored
- `robots.txt` and sitemaps per domain (Feature006 builds them; this feature serves them in production)
- runbook: `docs/RUNBOOK.md` (deploy, roll back, restore, rotate a secret, add a city, what to do when a source breaks)

**Out:**
- autoscaling, multi-server setups, Kubernetes
- paid observability suites

## 3. Environments
| Env | Where | Data |
|---|---|---|
| dev | developer machine | Neon `production`/`dev` branch (dev data) |
| test | CI and local tests | Neon `test` branch / CI Postgres service |
| prod | India server (GSX-49) | Postgres 18 on the server or a managed Postgres in an Indian region; S3 in India |

## 4. Rollback
- Every deploy is tagged (`deploy-YYYYMMDD-HHMM`). `deploy/rollback.sh <tag>` restores the previous build.
- Migrations must be backward compatible for one release (expand, then contract). A migration that cannot be rolled back needs an ADR.

## 5. Acceptance criteria
- [ ] Merging to `main` with green CI deploys to production without manual steps; a failed deploy leaves the previous version running.
- [ ] All five hosts serve over HTTPS through Cloudflare; `ops.xfoundry.co.in` is the only host serving `/admin`.
- [ ] Production refuses to start with `STORAGE_DRIVER=local` or a missing secret.
- [ ] A pre-deploy backup is taken before migrations; the restore script restores the latest backup into a scratch database and runs a row-count check.
- [ ] Daily backups run and are kept off the server for the documented periods.
- [ ] Uptime monitor alerts within 3 minutes when `/api/v1/health` returns 503 or a home page fails.
- [ ] Analytics show page views per site separately; no cookies are set; no IP or personal data is stored.
- [ ] `docs/RUNBOOK.md` covers deploy, rollback, restore, secret rotation, adding a city and handling a broken source.
- [ ] No secret appears in the repo, CI logs or the build output (CI check).

## 6. Owner tasks this feature needs
GSX-49 (India server), GSX-50 (DNS), the S3 bucket and credentials. Build and test everything that does not need them (scripts, pipeline with a dry-run target, docs); mark the rest `needs-owner`.
