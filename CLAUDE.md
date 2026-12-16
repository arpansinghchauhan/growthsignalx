# CLAUDE.md — GrowthSignalX

One system that collects official city information, verifies every fact against its source, and publishes it as two sites: **जानकार बनो (Jaankar Bano)** and **GrowthSignal X**. Multi-city, launching in Kanpur.

## How work is done here
- **Every feature or Jira issue is built with `docs/Implement.md`.** Typical requests: "Execute docs/Implement.md for GSX-10" or "… for docs/features/Feature001.md". Follow every step; never skip Step 6 (code quality) or Step 7 (docs).
- **Load context progressively** (tiers in `docs/Implement.md` Step 1): the Jira issue, then `docs/reports/INDEX.md` and the feature `SUMMARY.md`, then only the spec sections, ADRs and reference files the ticket touches. Never read every spec, ADR or report. Search before reading; read ranges; do not print whole diffs or test logs.
- **Specs are the source of truth:** `docs/features/Feature00N.md`. A Jira issue defines the scope of one piece of work and links its spec section; it never replaces the spec.
- **Stack, commands and folder layout:** `docs/features/Feature001.md` (sections "Tech stack", "Commands", "Repository structure").
- **Binding rules:** `ENGINEERING_STANDARDS.md` and `docs/ADR/` (0001–0014). If a rule blocks you, stop and report; do not work around it.
- **Project memory:** `docs/ARCHITECTURE.md` → "Living conventions" (reference files, patterns, gotchas, Jira conventions). Read it before coding; update it after each feature.
- **Progress log:** `docs/status/status.md`. **Implementation reports:** one per slice under `docs/reports/<Feature>/` (index: `docs/reports/INDEX.md`); the former `AUTOPILOT_LOG.md` is frozen in `docs/reports/archive/`.

## Jira (space GSX, arpansinghchauhan.atlassian.net)
- Before starting: read the issue, move it to **In Progress**.
- Branch `GSX-<n>-<short-slug>`; every commit message starts with `GSX-<n>:`.
- When finished: comment the implementation summary, test results and known gaps on the issue, move it to **In Review**. **Never move an issue to Done.**
- Stay within the issue's scope; propose a new issue for anything extra.

## Non-negotiables (details in ENGINEERING_STANDARDS.md)
- Nothing is published without verified evidence (document, page, quote) for every required field (ADR-0003, ADR-0007).
- Hindi PDFs are read as page images, never through embedded text (ADR-0005).
- Polite collection: identify the bot, ≥3 s per host, respect robots.txt, never bypass captcha or login, never disable TLS verification (ADR-0004).
- No personal data of private individuals in any public output; allottee and beneficiary lists are stripped (Feature004).
- Every public query is filtered by edition and city through the shared helper (ARCHITECTURE §5.1). Admin lives only on `ADMIN_HOST`.
- Config comes from `config/` and environment variables read in one place; never hard-code a brand, city, domain or secret.
- Tests never call live government sites.
