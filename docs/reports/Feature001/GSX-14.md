# GSX-14 — Web shell: host → edition, ADMIN_HOST, EDITION_LOCK, design tokens, fonts, no-raw-hex lint

- Feature: Feature001
- Jira: GSX-14
- PR: #9
- Status: merged
- Date: 2026-12-15

## Implementation summary

`apps/web/proxy.ts` (host → edition, forwards `X-Edition`, `ADMIN_HOST`, `EDITION_LOCK`, dev `EDITION_OVERRIDE`) over pure rules in `lib/edition-routing.ts`, an API lookup with a 60 s cache (`lib/edition-resolver.ts`) and the web app's only environment reader (`lib/config.ts`); `styles/tokens.css` with every Feature006 §5.2–5.4 token; Tailwind 4 reading those variables; self-hosted Mukta (600/700) and Noto Sans Devanagari (400/500/600) woff2, Devanagari + Latin, with licences; `lang="hi"` layout preloading one weight per family; token-styled placeholder home; ESLint rules for raw colours and `process.env`, plus a test that also scans CSS

Spec coverage: the two open Feature001 §9 criteria are met (home page with `lang`, tokens and fonts, no raw hex; `/admin` 404 on public domains, works on `ADMIN_HOST`, `EDITION_LOCK` refuses other hosts). Feature001 is now Complete

## Verification and tests

web 56 unit (proxy, path tricks, matcher, routing, resolver, config, tokens scan, fonts, home), api 276 unit, 1 Playwright run locally (checks computed token colours and font loading); lint, typecheck, format, build clean

## Independent review

round 1 BLOCK (encoded /admin paths, no path-trick or matcher tests); fixed with a canonical path (decoded, case-folded, slashes, dot segments, `;params`, NUL), tests, X-Edition stripped on ADMIN_HOST, bounded resolver cache, normalised domains, anchored tokens check

## Decisions and deviations

Decisions: file is `proxy.ts` because Next 16 renamed `middleware.ts`; only the `Host` header is trusted (`X-Forwarded-Host` is client-controlled and could unlock `/admin`); a browser-sent `X-Edition` is deleted and replaced; `ADMIN_HOST` serves `/admin/*` and `/api/*` only, `/` there is 404; under `EDITION_LOCK` the host must be one of the locked edition's own domains (the API answers unknown hosts with the default edition), `ADMIN_HOST` is exempt; API failure gives 503, never a guess; `EDITION_OVERRIDE` is ignored when `NODE_ENV=production`; added env `API_BASE_URL` (default `http://localhost:3001`); Tailwind 4.3.5 with `@config` so `tailwind.config.ts` stays as the spec lists it; fonts copied from `@fontsource` (SIL OFL) and the packages removed; the rgba card shadow became the token `--shadow-card`; both editions use `lang="hi"` until Feature008; Playwright config forces `EDITION_OVERRIDE`

Deviations: `proxy.ts` instead of `middleware.ts` (Next 16 name; spec and ARCHITECTURE text updated). No ADR changes

## Unresolved findings

the `ADMIN_HOST` rule that `/` there is 404; that the production reverse proxy passes the original `Host` header (GSX-49); the font weights (Mukta 600/700, Noto 400/500/600)

## Dependencies and follow-ups

none yet

## Execution metrics

Measured from local Claude Code transcripts, attributed by git branch or ticket mention (a slice can include side sessions):

| Sessions | Completed | Cut off by a limit | Main turns | Reviews | Output tokens | Cache write | Cache read | Subagent cache read |
|---:|---:|---:|---:|---:|---:|---:|---:|---:|
| 2 | 2 | 0 | 107 | 2 | 115k | 399k | 16.5M | 1.4M |

Token counts are measured. They are not charges and not subscription quota.

_Migrated from the former AUTOPILOT_LOG.md (kept in `archive/`). Wording is the original; only the layout changed._
