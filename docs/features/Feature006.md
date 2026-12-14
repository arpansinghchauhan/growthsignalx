# Feature006 — Public Website

- **Status:** Planned
- **Last Updated:** 2026-12-15
- **Depends on:** Feature001, Feature004 (records), Feature005 (publishing). Pages can be built against seeded published records before Feature005 is complete.
- **Visual reference:** design canvas "Kanpur updates website design" (boards: Home mobile, Record page mobile, Home desktop, Style). Build to it and to section 5.

## 1. Summary
The Hindi-first, mobile-first public site. It shows published records (benefits and opportunities first), lets people filter by audience and area, see deadlines, check the proof behind every fact, share on WhatsApp, read corrections and send tips. It must be fast on a low-end Android phone.

## 2. Scope
**In:**
- public read API, tips endpoint and Tip model
- all public pages, components, design tokens, SEO, offline cache
- revalidation on publish events

**Out:**
- delivery channels (reels, WhatsApp channel)
- the personal eligibility finder
- ads

## 3. Data model
**Tip** (mutable, soft delete)

| Field | Type | Notes |
|---|---|---|
| text | text, ≤2,000 chars | |
| photoKey | string? | |
| areaId | uuid? | |
| contact | string? | **internal only, never returned by public endpoints** |
| status | enum `new`, `converted`, `dismissed` | |
| intakeItemId | uuid? | |
| ipHash | string | for rate limiting |
| audit fields | | |

## 4. Public API (all `@Public()`, cached, published records only)

**Shared rules:**
- Never include: tip contact, editor notes, raw text, personal-data-flagged document links, unverified fields, or records with lifecycle ≠ `published`.
- Records tagged `election` are excluded while `ELECTION_SILENCE=true`.

| Method | Path | Description |
|---|---|---|
| GET | /api/v1/public/home | Sections: openClosingSoon (3), newOpportunities (3), moneyUpdates, cityChanges, active alerts |
| GET | /api/v1/public/records | Filters: type, audience[], area, body, availability, q (search Hindi/English, transliteration-tolerant); sort `closing` or `newest`; paginated |
| GET | /api/v1/public/records/:slug | Full record: public fields, eligibility, documents, how to apply, dates, source box (body, document title/date, official link, archived-copy link unless PII-flagged, verifiedAt), corrections, related (3) |
| GET | /api/v1/public/deadlines | Grouped into today / this week / this month; closed records never included |
| GET | /api/v1/public/areas | Areas for the picker (name, aliases) |
| GET | /api/v1/public/audiences | Audience chips |
| GET | /api/v1/public/corrections | Correction log, newest first, paginated |
| GET | /api/v1/public/documents/:id/copy | Archived copy (redirect to a short-lived signed URL); 404 if PII-flagged or not linked to a published record |
| POST | /api/v1/public/tips | Text, optional photo, optional area, optional contact; honeypot field; rate limit 5/hour/IP |

**Caching:**
- HTTP cache headers of 60 s plus Next.js ISR.
- On `review.record.published`, `review.record.unpublished` and `review.correction.published`, revalidate the affected pages (record, home, listings).

**Error codes:**
- `TIP_RATE_LIMITED`
- `TIP_INVALID`
- `DOCUMENT_NOT_PUBLIC`

## 5. Design: look, navigation, flows and components

### 5.1 Design principles
1. **Benefit first.** Every card leads with what the reader gets or must do, then the deadline, then the department.
2. **One glance, one action.** Each record page has exactly one primary button (apply, or view the official notice).
3. **Proof is visible.** Every card shows its source department; every record page shows the source box and the verification date.
4. **Hindi that a Class 8 reader understands.** Short sentences, everyday words, numbers in Indian format.
5. **Fast on a ₹8,000 phone.** Text first; images optional; nothing that blocks reading.

### 5.2 Colour tokens (light theme, v1)

| Token | Hex | Use |
|---|---|---|
| `--ink` | `#14212B` | Main text, headings |
| `--ink-2` | `#4A5A66` | Secondary text (passes 4.5:1 on `--paper`) |
| `--paper` | `#FAF7F1` | Page background (warm off-white) |
| `--surface` | `#FFFFFF` | Cards |
| `--line` | `#E6E0D5` | Borders, dividers |
| `--primary` | `#0E5C57` | "Ganga teal": brand, primary buttons, links |
| `--primary-ink` | `#FFFFFF` | Text on primary |
| `--primary-soft` | `#E3F0EE` | Selected chips, info backgrounds |
| `--accent` | `#E9A21B` | "Marigold": highlights, money badges, brand mark (**never as text colour on light backgrounds**; use with `--ink` text) |
| `--accent-soft` | `#FCEFD3` | Money/benefit badge background |
| `--open` | `#1E7A46` / bg `#E4F4EA` | Status "खुला" (open) |
| `--closing` | `#9A4A00` / bg `#FDEBD3` | Status "जल्द बंद" (closing soon) |
| `--closed` | `#5F6B73` / bg `#ECEEEF` | Status "बंद" (closed) |
| `--alert` | `#B3261E` / bg `#FCE8E6` | Disruption alerts only (power, water, road) |
| `--focus` | `#1A73E8` | Keyboard focus ring (3 px) |

Rules:
- Text contrast ≥4.5:1 everywhere, including small grey labels.
- Status is never shown by colour alone: always word + icon + colour.
- Red is reserved for disruption alerts and errors.

### 5.3 Typography
- **Headings:** `Mukta` (Devanagari + Latin), weights 600/700.
- **Body:** `Noto Sans Devanagari`, weights 400/500/600.
- **Numbers:** `font-variant-numeric: tabular-nums` in tables, amounts and countdowns.
- Self-host fonts (woff2, Devanagari + Latin subsets only), `font-display: swap`.

| Style | Mobile | Desktop | Line height |
|---|---|---|---|
| Display (home hero) | 28 px / 700 | 44 px / 700 | 1.25 |
| H1 (record title) | 24 px / 700 | 34 px / 700 | 1.3 |
| H2 (section) | 20 px / 600 | 24 px / 600 | 1.35 |
| Body | 17 px / 400 | 18 px / 400 | 1.65 (Devanagari needs more height) |
| Small / meta | 14 px / 500 | 14 px / 500 | 1.5 |

Minimum body size 16 px. Never set Hindi in all-bold blocks.

### 5.4 Spacing, shape, elevation
- 4-px base scale: 4, 8, 12, 16, 20, 24, 32, 40, 56, 72.
- Radius: cards 16 px, buttons and inputs 12 px, chips 999 px.
- Elevation: cards use a 1 px `--line` border plus `0 1px 2px rgba(20,33,43,.06)`; no heavy shadows.
- Touch targets ≥44 × 44 px.
- Content max width: 1200 px; reading column 720 px.

### 5.5 Writing conventions
- Amounts: `₹1,20,000` (Indian grouping).
- Dates: `15 जनवरी 2027`; relative countdown `6 दिन बाकी` (6 days left), `आज आखिरी दिन` (today is the last day).
- Eligibility always starts "आप पात्र हो सकते हैं यदि…" (you may be eligible if…).
- Button verbs: "आवेदन करें" (apply), "आधिकारिक सूचना देखें" (see official notice), "WhatsApp पर भेजें" (send on WhatsApp).
- Department names in full on first mention, then the short form (KDA, नगर निगम).

### 5.6 Navigation
**Mobile (primary):**
- **Top bar:** brand mark, search icon, language toggle (हिं / EN).
- **Bottom nav (5 items, fixed):** होम (home) · योजनाएं (schemes) · अवसर (opportunities) · अंतिम तिथि (last dates) · मेरा इलाका (my area).
- Each item has an icon + label. The current item uses `--primary` and a 3 px top indicator.

**Desktop:**
- Top nav with the same 5 items.
- Search field visible in the header.
- "WhatsApp पर जुड़ें" (join on WhatsApp) button on the right. It is a placeholder until delivery channels are decided; hide it behind a config flag.

**Footer (all sizes):**
- हमारे बारे में (about us) · सुधार (corrections) · सूचना भेजें (send a tip) · शिकायत (complaints) · नियम (rules)
- One-line disclosure: "हर सूचना आधिकारिक स्रोत से, हमारी टीम द्वारा जांची गई" (every update comes from an official source and is checked by our team).

### 5.7 Key user flows (each must work end to end)
1. **Find and apply:**
   1. Home or Schemes.
   2. Filter by audience chip.
   3. Open a record card.
   4. Read benefit, eligibility and documents.
   5. Tap "आवेदन करें" (apply).
   6. An interstitial sheet: "आप सरकारी वेबसाइट पर जा रहे हैं" (you are going to a government website), showing the domain, plus a reminder: "कोई शुल्क किसी एजेंट को न दें" (do not pay any fee to an agent).
   7. Open the official link in a new tab.
2. **Don't miss a deadline:** Last dates page shows records grouped as **आज / इस सप्ताह / इस महीने** (today / this week / this month). Each item shows a countdown chip. Closed items are never listed.
3. **My area:**
   - The first visit to "मेरा इलाका" asks the visitor to pick an area. Search the area list by Hindi or English name; use aliases.
   - Store the choice in `localStorage` (wrapped in try/catch).
   - Show area-tagged records plus city-wide alerts. A "बदलें" (change) link lets the visitor pick again.
4. **Check the proof:** the source box on a record page shows department, document title, document date, our verification date, and links to "आधिकारिक लिंक" (official link) and "हमारी सहेजी प्रति" (our saved copy). The saved copy opens in an in-page viewer; it is hidden if the document is PII-flagged.
5. **Share:** "WhatsApp पर भेजें" opens `https://wa.me/?text=` with the title, a one-line benefit, the last date and the page URL. "लिंक कॉपी करें" (copy link) shows a toast.
6. **Send a tip:** a three-field form (text, optional photo, optional area) plus an optional contact field labelled "सिर्फ जवाब देने के लिए" (only to reply to you). Success screen: "धन्यवाद — हम आधिकारिक स्रोत से जांच कर ही प्रकाशित करते हैं" (thank you; we publish only after checking with the official source).
7. **See a correction:** a corrected record shows a neutral notice at the top: "इस सूचना में [तारीख] को सुधार किया गया" (this update was corrected on [date]), linking to the history.

### 5.8 Audience chips (v1 filter, not the personal finder)
छात्र (students) · नौकरी (jobs) · किसान (farmers) · महिलाएं (women) · वरिष्ठ नागरिक (senior citizens) · श्रमिक (workers) · व्यापार/उद्यम (business) · आवास (housing).
- Each record carries 0..n audience tags, set by extraction and confirmed by the editor.
- Chips scroll horizontally on mobile, can be multi-selected and are reflected in the URL query.

### 5.9 Components (build as a small component library; each with loading, empty and error states)

| Component | Contents |
|---|---|
| `RecordCard` | Type badge (योजना / अवसर / अंतिम तिथि / अलर्ट / मूल्य बदला), title (max 2 lines), benefit line (max 1 line, `--accent-soft` money badge when an amount exists), `DeadlineChip`, area, source department ("स्रोत: KDA"), and a ✓ "जांचा गया" (verified) mark |
| `DeadlineChip` | Days left with an icon. ≤3 days uses `--closing` colours; today shows "आज आखिरी दिन"; closed shows `--closed` |
| `StatusBadge` | खुला / जल्द बंद / बंद (open / closing soon / closed) |
| `AlertBanner` | Disruption alerts only: area, time window, source. Dismissible per session |
| `SourceBox` | See flow 4 |
| `EligibilityList` | Ticked list starting "आप पात्र हो सकते हैं यदि…" |
| `DocumentsList` | Checklist of required documents (printable) |
| `HowToApply` | Numbered steps; online and offline (Kanpur office/camp with address) as two tabs |
| `ShareBar` | WhatsApp + copy link |
| `FilterChips`, `AreaPicker`, `SearchBox` | Search covers titles, departments and areas, Hindi and English, transliteration-tolerant |
| `EmptyState` | Friendly line plus a link to "सभी योजनाएं" (all schemes) |
| `CorrectionNotice`, `DisclosureFooter` | |

### 5.10 Page layouts
- **Home (mobile):**
  1. Top bar.
  2. Greeting strip with today's date and "कानपुर" plus the promise line.
  3. `AlertBanner` (if any).
  4. Section "आवेदन जारी — जल्द बंद" (applications open, closing soon): 3 cards + "सभी देखें" (see all).
  5. Audience chips.
  6. "नए अवसर" (new opportunities): 3 cards.
  7. "आपके पैसे की बात" (about your money): price changes and RBI or bank rules.
  8. "शहर में क्या बदल रहा है" (what's changing in the city): projects and civic updates.
  9. Trust strip ("कैसे जांचते हैं", how we check).
  10. Footer.
- **Home (desktop):** a 12-column grid.
  - Hero row: the promise line + search on the left; on the right, a "इस हफ्ते की आखिरी तारीखें" (this week's last dates) panel.
  - Below: a two-column body (main feed and a side rail with area picker, audience chips and the trust box).
- **Record page:**
  - Breadcrumb, type badge + status badge, H1, summary, then the primary button (sticky at the bottom on mobile).
  - Blocks in this order: क्या मिलेगा (what you get) → कौन पात्र (who is eligible) → ज़रूरी दस्तावेज़ (documents needed) → आवेदन कैसे करें (how to apply) → ज़रूरी तारीखें (key dates) → स्रोत (source) → share → related records.
- **Listings:** sticky filter row (chips + sort: "जल्द बंद होने वाले पहले" closing soonest first / "नए पहले" newest first), then a card list. Pagination is "और देखें" (see more), not infinite scroll.

### 5.11 Motion and states
- Motion is limited to 150–200 ms fades and position changes. Respect `prefers-reduced-motion`.
- Skeleton cards while loading (no spinners on content).
- Offline: show the last cached home with a quiet "ऑफलाइन — पुरानी जानकारी दिख रही है" (offline: showing older information) bar. A service worker caches the home page and the last 20 visited records.

### 5.12 Accessibility and performance acceptance
- WCAG 2.2 AA:
  - Contrast as in 5.2.
  - Every control is a real `<button>`, `<a>` or `<input>` with a label.
  - Visible focus ring.
  - `lang="hi"` on Hindi content and `lang="en"` on English fragments.
- Public pages: ≤100 KB JS (gzipped) on the record page, LCP ≤2.5 s on a simulated slow 4G mid-range Android, CLS ≤0.05.
- Fonts: preload one weight of each family; the rest are lazy.
- Design tokens live in one file (`/apps/web/styles/tokens.css`) as CSS variables matching 5.2–5.4. Components use tokens only, never raw hex.

```css
:root{
  --ink:#14212B; --ink-2:#4A5A66; --paper:#FAF7F1; --surface:#FFFFFF; --line:#E6E0D5;
  --primary:#0E5C57; --primary-ink:#FFFFFF; --primary-soft:#E3F0EE;
  --accent:#E9A21B; --accent-soft:#FCEFD3;
  --open:#1E7A46; --open-bg:#E4F4EA; --closing:#9A4A00; --closing-bg:#FDEBD3;
  --closed:#5F6B73; --closed-bg:#ECEEEF; --alert:#B3261E; --alert-bg:#FCE8E6; --focus:#1A73E8;
  --radius-card:16px; --radius-ctl:12px;
  --font-head:"Mukta",system-ui,sans-serif; --font-body:"Noto Sans Devanagari",system-ui,sans-serif;
}
```


## 6. Pages and routes (Next.js `app/(public)`)
| Route | Page |
|---|---|
| `/` | Home (5.10) |
| `/u/[slug]` | Record page |
| `/yojana` | Benefits listing |
| `/avsar` | Opportunities (jobs, admissions, trainings) |
| `/deadlines` | Last dates, grouped |
| `/kshetra/[area]` | By area; `/kshetra` opens the area picker |
| `/vibhag/[body]` | By department |
| `/sudhar` | Corrections log |
| `/hamare-bare-mein` | About and disclosure (who runs it, funding, paid-content rules, verification process, contact) |
| `/suchna-bheje` | Tip form |
| `/shikayat` | Grievance contact placeholder (pending the legal review of the IT Rules) |

Plus: SEO (server-rendered, structured data `GovernmentService`/`Event` where appropriate, sitemap.xml, Hindi meta, Open Graph image per record with title and deadline).

## 7. Events
- Emits `public.tip.received`.
- Listens for the review events, to revalidate pages.

## 8. Acceptance criteria
- [ ] All seven flows in 5.7 pass end to end in Playwright on a mobile viewport (390 px) and on desktop.
- [ ] No public response or rendered page contains a tip contact, a personal-data value, or a link to a PII-flagged document. An automated test scans rendered HTML for name/phone patterns from flagged fixtures.
- [ ] Closed records never appear under "आवेदन जारी" (applications open) or on `/deadlines`; an expired record's badge shows "बंद" (closed) automatically.
- [ ] With `ELECTION_SILENCE=true`, election-tagged records are absent from every public endpoint and page.
- [ ] Lighthouse mobile performance ≥85 on `/` and `/u/[slug]`; LCP ≤2.5 s on simulated slow 4G; CLS ≤0.05; record page JS ≤100 KB gzipped.
- [ ] WCAG 2.2 AA checks pass (axe) on all public pages; all interactive elements are real buttons, links or inputs with labels; contrast as in 5.2.
- [ ] No raw hex colours outside `apps/web/styles/tokens.css`; all UI strings come from `i18n/hi.json` / `en.json`.
- [ ] The apply interstitial shows the destination domain and the "कोई शुल्क किसी एजेंट को न दें" (don't pay any agent) warning before opening the official link.
- [ ] The WhatsApp share text includes the title, the benefit line, the last date and the page URL.
- [ ] Tips: the honeypot and the 5/hour/IP limit work; the success screen text matches 5.7.
- [ ] Offline: after one visit, the home page and the last 20 viewed records load offline with the offline bar.
- [ ] Publishing or correcting a record revalidates its page and the home page within 60 s.

## 9. Tests required
- API: every public endpoint's filters, exclusion rules (lifecycle, PII, election) and rate limit.
- Web: component tests for every component in 5.9; Playwright flows; axe; Lighthouse CI budget.
