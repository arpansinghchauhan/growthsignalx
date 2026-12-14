# ADR-0010: Two editions (two brands) on one system

- Status: Accepted
- Date: 2026-12-15

## Context
The same official data serves two very different readers:
- **Jaankar Bano (जानकार बनो)** — Hindi-speaking working people, labourers, lower and middle service class, rural and urban. They need benefits, jobs, ration, pension, scholarships, labour-board help, camps, utility cuts, mandi prices. Simple spoken Hindi, mobile, WhatsApp-first.
- **GrowthSignal X** — upper-middle class and wealthy residents, business owners, property buyers. They need land-use and master-plan changes, development-authority plots, infrastructure progress, tenders, rates (RBI, FD, small savings, gold), tax and GST changes, school admissions. Polished English (Hindi optional), desktop and mobile.

Running two separate systems would double collection, verification and cost.

## Decision
1. **One system, two editions.** Sources, collection, extraction, evidence, cities and the publish gate are shared. Facts are verified once.
2. **Edition** is a first-class entity (`jaankar-bano`, `growthsignalx`), defined in `config/editions/<slug>.yaml`: name, domains, default language, theme, navigation, content-type weights, banned words.
3. **Per-edition copy.** A Record has zero, one or two **RecordEditionCopy** rows: title, summary, "what it means for you", "what to do", in that edition's voice. Every sentence must be supported by the Record's verified evidence; no new facts.
4. **Relevance per edition.** The AI suggests which editions a record fits (with a reason); the editor decides. A record may go to one or both.
5. **Publish per edition.** The publish gate runs per (record, edition). Each copy is approved separately; facts are approved once.
6. **One web app, two domains.** `apps/web` resolves the edition from the request host (`jaankarbano.com`/`.in` → jaankar-bano, `growthsignalx.com`/`.in` → growthsignalx; `EDITION_OVERRIDE` in dev). Each edition has its own theme, fonts, navigation and copy. Admin is shared.
7. **Separate identities in public.** Neither site links to or mentions the other as "the site for the other class". Both show "an XFoundry product" in the footer and About page.
8. **GrowthSignal X guardrails:** it is not investment advice. A banned-words check blocks "buy", "sell", "returns", "guaranteed", "multibagger", "invest now" (and Hindi equivalents) in its copy, and every page carries "No investment tips. Only official records, checked."

## Consequences
- Editor writing load roughly doubles for records that go to both. Mitigation: AI drafts both copies; GrowthSignal X publishes fewer, larger items (a daily brief and a weekly digest).
- Launch order: Jaankar Bano first (mid-January 2027); GrowthSignal X about 6 weeks later, on the same data.
