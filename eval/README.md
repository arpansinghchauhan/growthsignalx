# Extraction eval set (Feature004 §8)

`pnpm eval` runs every labelled document through triage and extraction and writes `EVAL_REPORT.md` at the repo root.

## Adding a document
1. Render the pages to images (ADR-0005; never extract text from a PDF) and put them in `eval/documents/<id>/001.png`, `002.png`, …
2. Label it in `eval/expected/<id>.json`:

```json
{
  "id": "up-benefit-001",
  "titleRaw": "Title as the source lists it",
  "sourceName": "information.up.gov.in",
  "contentType": "benefit",
  "devlys": true,
  "namedList": false,
  "fields": { "lastDate": "2026-12-31", "benefitAmount": 5000 },
  "keyFields": ["lastDate", "benefitAmount"]
}
```

`fields` holds only what the document states; names and types follow `FIELDS_BY_TYPE`. `keyFields` defaults to every field.

## The set the spec needs
20 real documents from the v1 sources, at least 5 with DevLys fonts (`devlys`) and at least 3 with named lists (`namedList`). The report lists any shortfall.

## Running
- Without `ANTHROPIC_API_KEY` the mock answers: the report is marked **Mock run** and proves only that the harness works.
- With a key it calls the real models (`MODEL_TRIAGE`, `MODEL_EXTRACT`). Set `EVAL_PRICE_IN_PER_MTOK` and `EVAL_PRICE_OUT_PER_MTOK` (USD per million tokens) to get cost and the projected monthly cost at 100 documents/day.
- The PII target reads "not measured" until the pipeline exposes a personal-data flag (`readPiiFlag` in `eval-runner.ts`); it is never reported as met without one.
