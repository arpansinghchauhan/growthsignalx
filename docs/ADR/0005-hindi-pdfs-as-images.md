# ADR-0005: Read Hindi PDFs as page images with a vision model

- Status: Accepted
- Date: 2026-12-15

## Context
Many UP government PDFs, e.g. on information.up.gov.in, embed the legacy DevLys010 font, so extracted text is garbage. Others are scanned.

## Decision
- Render every PDF page to PNG (mupdf, 150–200 DPI, capped at 30 pages, configurable).
- Have the Claude vision model read the pages.
- Do not rely on embedded text for Hindi. Font converters and a separate OCR service are not used in v1.

## Consequences
- One reading path handles digital, legacy-font and scanned documents alike.
- Cost scales with pages. Feature004 measures it in its eval.
