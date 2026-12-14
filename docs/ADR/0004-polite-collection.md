# ADR-0004: Polite, lawful collection

- Status: Accepted
- Date: 2026-12-15

## Decision
- **Identify the bot:** the User-Agent names the product and a contact URL.
- **Rate limit:** ≥3 s between requests to the same host. Respect robots.txt.
- **Never bypass a captcha or a login.** Such sources are handled manually by the editor.
- **Never disable TLS verification.** A certificate error marks the source `unavailable`.
- **No scraping of social platforms.** Editors paste links and attach screenshots.
- **Archive everything we cite** (sha256 + timestamp).

## Consequences
On 14 Dec 2026 these sources had to be manual: UP e-tender (captcha), Sewayojan (login + captcha), pensions and KESCO (TLS errors).
