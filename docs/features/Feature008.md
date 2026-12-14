# Feature008 — GrowthSignal X Edition

- **Status:** Planned (v1.5, about 6 weeks after v1)
- **Last Updated:** 2026-12-15
- **Depends on:** Feature001 (Edition model), Feature004 (`editionize`), Feature005 (per-edition review and gate), Feature006 (shared `apps/web` edition plumbing, components, city resolution)
- **Decision record:** ADR-0010

## 1. Summary
The English-first public site of the **GrowthSignal X** edition, served from `growthsignalx.com`. It uses the same verified records as Jaankar Bano and shows only records with a published GrowthSignal X copy. It answers one question for residents, owners and businesses: **"What is changing in my city, and why does it matter to me?"** It is calm, precise and source-first. **It never gives investment advice.**

## 2. Scope
**In:**
- the `signal` theme (tokens, type, components) on the shared `apps/web`
- pages: Brief (home), Record, Projects, Land and plans, Rates, Tenders, Weekly digest archive, City picker, Settings, About, Corrections
- a weekly digest page generated from the week's published GrowthSignal X copies (editor approves before publishing)
- an email subscription for the weekly digest (double opt-in, unsubscribe in every email, email stored only for this purpose)
- English and Hindi UI (English default)

**Out:**
- ads and sponsored content
- paid plans
- charts of prices or predictions of any kind
- any "buy/sell/invest" guidance

## 3. Data model
**DigestIssue** (mutable, versioned): `editionId`, `cityId`, `weekStart` (date), `title`, `intro`, `items` (ordered recordEditionCopy ids), `status` (`draft`/`published`), `publishedAt`, audit fields. Unique (editionId, cityId, weekStart).

**Subscriber** (mutable, soft delete): `editionId`, `email` (unique per edition), `cities` (slugs), `status` (`pending`/`confirmed`/`unsubscribed`), `confirmToken`, `confirmedAt`, `unsubscribeToken`, audit fields. Personal data: never exported, never shared, deleted on request.

## 4. Design: the `signal` theme

### 4.1 Principles
- **Calm authority.** It should feel like a well-edited briefing, not a news ticker or a trading app. There are no flashing numbers, red/green price arrows or countdown hype.
- **Source first.** Every item shows the issuing body and document date next to the headline.
- **Scan in 60 seconds.** The home page is a brief: 5–8 items, each one line of "what changed" and one line of "why it matters".

### 4.2 Colour tokens
| Token | Hex | Use |
|---|---|---|
| ink | #111A24 | main text |
| ink-2 | #5A6472 | secondary text |
| paper | #F6F5F1 | page background |
| surface | #FFFFFF | cards |
| line | #E3E0D8 | borders |
| primary | #1D3B5A | links, active nav, buttons |
| primary-soft | #E6EDF4 | selected chips, tags |
| accent | #B8913A | the "X" mark, highlights, sparingly |
| accent-soft | #F5EDD9 | callouts |
| positive | #2E6A4E | "approved", "started" status |
| caution | #8A5300 | "deadline near" |
| alert | #A33A32 | "cancelled", "stayed by court" |
| focus | #1A73E8 | focus ring |

All text pairs meet WCAG AA. Status colours never carry meaning alone: there is always a word ("Approved", "Stayed").

### 4.3 Typography
- Headlines: **Source Serif 4** (600/700). Headings: 32/40 desktop H1, 24/32 mobile H1, 20/28 H2.
- UI and body: **Inter** (400/500/600), body 17/28 desktop, 16/26 mobile.
- Hindi: **Noto Sans Devanagari** as the fallback in both stacks.
- Numbers use tabular figures (`font-variant-numeric: tabular-nums`) in rates and tables.

### 4.4 Wordmark
"GrowthSignal" in Source Serif 4 semibold, ink, followed by a small accent-coloured "X" set slightly raised. The city is a pill beside it: "GrowthSignal X · Kanpur ▾" (city switcher from Feature006 §5.13).

### 4.5 Navigation
- **Top bar (desktop):** wordmark + city pill, then Brief · Projects · Land & plans · Rates · Tenders · Digest, then search, language (EN/हिं), settings.
- **Mobile:** top bar with wordmark + city pill + search; a bottom bar with Brief · Projects · Land · Rates · More.
- **Footer:** About · How we verify · Corrections · Contact · "an XFoundry product" · "No investment tips. Only official records, checked. This is not a government website."

### 4.6 Page layouts
- **Brief (home, `/[city]`):**
  1. Date line and city, then "This week in Kanpur" with 5–8 brief items. Each item has a tag (Land, Project, Rates, Tender, Court, Civic), a headline (what changed), one line "Why it matters", and the source line (body · document date · ✓ verified).
  2. "Deadlines that affect owners and businesses" (tenders, objections to plans, property-tax dates), at most 3.
  3. "Project tracker" strip: 3 projects with status words (Announced, Approved, Tendered, Work started, Completed, Stayed) and the date of the last official update.
  4. "Rates today": the RBI repo rate, small-savings rates, gold rate (with source and time); a table, not a chart.
  5. Weekly digest signup (email, double opt-in).
- **Record (`/[city]/u/[slug]`):** headline; source line; "What changed" (2–4 sentences); "Why it matters" (who is affected and how, strictly from the evidence); "Key facts" table (each value with the page and quote on tap); "Timeline" (earlier records on the same project or plan); "Official documents" (official link + archived copy unless PII-flagged); corrections; share.
- **Projects (`/[city]/projects`):** a list of tracked projects (Metro, corridor, roads, schemes) with status, last official update and area; filter by area and status.
- **Land & plans (`/[city]/land`):** master-plan changes, land-use changes, development-authority schemes and lotteries, objection windows. Never show named allottees or private land records (ENGINEERING_STANDARDS privacy rules).
- **Rates (`/[city]/rates`):** official rates with source and time; a 12-month history table where the source provides it. No forecasts.
- **Tenders (`/[city]/tenders`):** open tenders by department with value (if stated), last date and official link.
- **Digest (`/[city]/digest`, `/[city]/digest/[week]`):** the archive of weekly issues.

### 4.7 Writing rules for GrowthSignal X copy
- Lead with the change, then the consequence, then the source.
- Use exact figures and dates from the source; say "according to [body]".
- Never use: buy, sell, returns, profit, guaranteed, multibagger, invest now (and the Hindi equivalents); the banned-words list in `config/editions/growthsignalx.yaml` is enforced by the gate.
- "Why it matters" describes who is affected (residents of an area, plot owners in a scheme, businesses in a sector), not whether to act financially.

### 4.8 Accessibility and performance
- Same targets as Feature006 §5.12 (LCP ≤2.5s on 4G mid-range Android, CLS ≤0.1, keyboard and screen-reader navigable, 44px targets).

## 5. Pages and routes
Same routing as Feature006 (`/[city]/…`, `/settings`, `/shahar-chune` shown as `/cities` on this edition), plus `/[city]/projects`, `/[city]/land`, `/[city]/rates`, `/[city]/tenders`, `/[city]/digest`, `/[city]/digest/[week]`, `/subscribe/confirm`, `/unsubscribe`.

## 6. Endpoints
| Method | Path | Auth | Role | Notes |
|---|---|---|---|---|
| GET | /api/v1/public/:city/brief | Public | — | This week's published GrowthSignal X items for the city (plus state/national) |
| GET | /api/v1/public/:city/projects | Public | — | Tracked projects with latest status and timeline |
| GET | /api/v1/public/:city/rates | Public | — | Latest official rates with source and time |
| GET | /api/v1/public/:city/digest | Public | — | Digest issues, newest first |
| POST | /api/v1/public/subscribe | Public | — | Email + cities; rate limit 5/hour/IP; sends confirmation |
| GET | /api/v1/public/subscribe/confirm?token= | Public | — | Confirms |
| GET | /api/v1/public/unsubscribe?token= | Public | — | Unsubscribes |
| POST | /api/v1/admin/digest/:city/draft | Required | editor | Builds a draft issue from the week's published copies |
| POST | /api/v1/admin/digest/:id/publish | Required | editor | Publishes and queues the email send |

All public endpoints take the edition from `X-Edition` and return only that edition's published copies.

## 7. Events
`editions.digest.published`, `editions.subscriber.confirmed`, `editions.subscriber.unsubscribed`.

## 8. Acceptance criteria
- [ ] `growthsignalx.com` serves the `signal` theme in English by default; `jaankarbano.com` is unchanged.
- [ ] Only records with a published GrowthSignal X copy appear; a record published only to Jaankar Bano never appears here (test).
- [ ] Every item shows its source line; every key fact opens its page and quote.
- [ ] The footer line "No investment tips. Only official records, checked." is on every page.
- [ ] The gate blocks any GrowthSignal X copy containing a banned word (test).
- [ ] Rates show source and time; there are no charts, arrows or forecasts.
- [ ] Digest: the draft builds from the week's copies, an editor publishes it, and confirmed subscribers receive it; unsubscribe works from the email in one click.
- [ ] No private land records or named allottees appear on Land & plans (test with a fixture allottee list).
- [ ] Performance and accessibility targets from §4.8 pass.

## 9. Open questions
- The email provider for the digest (must allow an India-region or compliant setup).
- Whether the Hindi UI of this edition is needed at launch or can follow.
