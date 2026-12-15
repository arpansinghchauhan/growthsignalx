# Feature010 — Share Kit (WhatsApp-first)

- **Status:** Planned (v1.1, right after launch)
- **Last Updated:** 2026-12-15
- **Depends on:** Feature005 (published records), Feature006 (record pages, themes), Feature008 (GrowthSignal X theme, for its images)

## 1. Summary
Makes every update easy and attractive to share where the audience lives: WhatsApp first, then Instagram and X. It generates a share image for each record, and a daily "today's updates" post for the editor to publish on the brand's channels.

## 2. Scope
**In:**
- **Record share image (Open Graph):** generated per record and edition at publish time (1200×630 for links; 1080×1350 for status/feeds). Jaankar Bano: Hindi, large type, the benefit line, the last date with "X दिन बाकी", the city, the brand mark. GrowthSignal X: English, calm brief style. Regenerated on correction.
- **Daily post kit (admin page `/admin/share`):** each morning a draft "आज की सूचनाएं" / "Today in <City>" post per city and edition: 3–5 top records by attention score, as one image (1080×1350) plus caption text with links. The editor edits, approves and downloads or copies. Nothing is posted automatically.
- **Weekly carousel (Jaankar Bano):** up to 6 images for the week's top benefits and deadlines.
- Short links on the brand's own domain (`/s/<code>`) with per-channel tags for analytics (no third-party shortener).

**Out:**
- automatic posting to WhatsApp, Instagram or X (later; needs their business APIs and accounts)
- video or reels

## 3. Rules
- Images use only published, verified fields; the same evidence rules as the page.
- Every image shows the source body and "सत्यापित"/"Verified", and never a personal name, phone or document image.
- Election-tagged records are excluded while `ELECTION_SILENCE=true`.
- Fonts are self-hosted (Mukta, Noto Sans Devanagari, Source Serif 4, Inter); images render server-side, no external services.

## 4. Acceptance criteria
- [ ] Publishing a record creates its share images for each edition it is published to; WhatsApp and X link previews show them (test with Open Graph validators).
- [ ] Hindi text renders correctly (conjuncts and matras) in images; a visual snapshot test covers 5 tricky titles.
- [ ] The daily post kit drafts at 07:00 IST per city and edition; the editor can edit, approve, download the image and copy the caption.
- [ ] A correction regenerates the record's images.
- [ ] No image contains personal data; election-tagged records are excluded during silence.
- [ ] Short links redirect correctly and are counted per channel.
