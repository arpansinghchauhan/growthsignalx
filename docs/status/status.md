# Project Status

Last updated: 2026-12-15

## Shipped features
| Date | Feature | Name | Status |
|---|---|---|---|
| — | — | — | — |

## Quality
| Check | Status |
|---|---|
| Lint | not set up |
| Typecheck | not set up |
| Format | not set up |
| Unit tests | 0 |
| Integration tests | 0 |
| E2E tests | 0 |
| CI | not set up |

## Open blockers
- None for Feature001.

## 2026-12-15 — Rename and multi-city
- Product renamed to **सीधी सूचना (Seedhi Suchna)**; repo `seedhi-suchna`.
- ADR-0009 (multi-city) accepted. City model, per-city config (`config/cities/<slug>/`), shared state/national config (`config/shared/`), city-scoped editors, `/[city]/…` routes, city resolution (cookie → IP suggestion → picker), settings page and "मेरे शहर" dashboard.
- Kanpur is live at launch. Lucknow is included as a `coming_soon` example city.
