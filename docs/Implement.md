# Implementation Workflow (reusable, stack-agnostic)

**How to invoke:**
> "Execute docs/Implement.md for docs/features/Feature###.md"
> or, when the project uses an issue tracker: "Execute docs/Implement.md for GSX-14" (the issue names its feature spec)

This workflow is the same for every product. **Nothing in it is product- or stack-specific.**
- **The stack, the commands and the folder layout** come from `docs/features/Feature001.md` (sections "Tech stack", "Commands" and "Repository structure").
- **The binding rules** come from `ENGINEERING_STANDARDS.md` and `docs/ADR/`.
- **What this codebase has learned** (reference files, patterns, gotchas) lives in `docs/ARCHITECTURE.md` → "Living conventions". It is **not** kept in this file.

Execute every step in order. Never skip Step 6 (code quality) or Step 7 (documentation). If a step cannot be completed, report the blocker before moving on.

**MANDATORY:** before writing any code, create a task list with all 8 steps below.
- Mark each step `in_progress` when you start it and `completed` only when it is fully done.
- Do not skip or batch-complete steps.
- Step 7 must be completed before Step 8.

**Issue tracker (optional, generic).** If `docs/ARCHITECTURE.md` → "Living conventions" names an issue tracker (for example Jira with a project key), apply these rules in addition to the steps below:
- **Before Step 1:** read the issue. Its description gives the scope and links the spec section; the spec stays the source of truth. Move the issue to In Progress. Work on a branch named `<KEY>-<n>-<short-slug>`; start every commit message with `<KEY>-<n>:`.
- **Scope:** implement only what the issue covers. If the spec requires more, report it and suggest a new issue; do not silently widen scope.
- **After Step 8:** add a comment to the issue with the Implementation Report summary, test results and known gaps, then move it to In Review. **Never move an issue to Done**; the owner does that after review.
- If the tracker cannot be reached, continue the work and say so in the final report.

---

## Step 1 — Load project context (progressive; stop at the first tier that answers your question)

Context is paid for on every turn of the session, so load only what this ticket needs, in this order. Never "read everything first".

| Tier | Load | When |
|---|---|---|
| 0 | `CLAUDE.md` and `ENGINEERING_STANDARDS.md` (short, binding) | always; `CLAUDE.md` is already in context |
| 1 | The Jira issue: scope, acceptance criteria, linked spec section, blocking issues | always |
| 2 | `docs/reports/INDEX.md` → the `SUMMARY.md` of the issue's feature, plus the slice reports of its **blocking** issues | always; this replaces reading old status files and logs |
| 3 | The spec: only the sections the issue names (`grep -n '^## ' docs/features/Feature00N.md`, then read those sections). For commands, stack and layout read `Feature001.md` §3–§5 once. | always for the sections named; never the whole spec unless the issue spans it |
| 4 | `docs/ARCHITECTURE.md` → "Living conventions": list its headings first, read **Gotchas** and the entries for the layers you touch, and open only the reference files for those layers | when you write code |
| 5 | ADRs by trigger (table below); `docs/DATA_MODEL.md` and `docs/API_SPEC.md` only when you add or change a model or endpoint, and then only the sections you touch | when the trigger applies |
| 6 | `docs/ROADMAP.md`, `docs/status/status.md`, earlier `Feature###_IMPLEMENTATION_STATUS.md`, source files outside the reference files | only when a dependency or a known gap is in question |

**ADR triggers.** Read the whole ADR when your work touches its topic. If you are unsure, read it. Never contradict an ADR you have not read.

| Your work touches | Read |
|---|---|
| publishing, review, verification, evidence per field | 0003, 0007 |
| fetching, robots, rate limits, source access | 0004 |
| PDFs, scans, Hindi documents, AI extraction | 0005 |
| jobs, queues, workers | 0006 |
| modules, layering, framework versions | 0001, 0002, 0012, 0013 |
| hosting, local development | 0008, 0011 |
| city scoping, multi-city data | 0009 |
| editions, public pages, domains | 0010 |
| participation content | 0014 |

Record in the slice report which tiers you needed beyond 3. If a document you did not read turns out to matter, read it then; do not preload it.

If `Feature001` is the feature being implemented, `ARCHITECTURE.md` "Living conventions" may still be empty. That is expected.

**Tool output discipline (applies to every step).** Search before you read (`grep -n`, headings) and read line ranges, not whole files. Do not print whole test logs or whole diffs: run the command, show the summary line, and open only the failing part. For PR facts (changed files, diff statistics, CI state) use `node scripts/review/evidence.mjs <pr>`, not a diff in your context.

---

## Step 2 — Read the feature spec

Parse `docs/features/<Feature>.md` and write an internal checklist:

- **What it does:** one sentence.
- **Dependencies:** which earlier features must be complete (check the feature `SUMMARY.md` under `docs/reports/` and the issue's blocking issues; `docs/status/status.md` only if still unclear). If one is missing, stop and report.
- **Layers touched:** schema/migration, DTOs/validation, repository, service, controller/routes, module wiring, jobs/workers, frontend, config, scripts.
- **New models:** names, fields, indexes, relations, audit fields (`createdAt`, `updatedAt`, `createdBy`, `updatedBy`), soft delete (`deletedAt`) unless the spec says the model is immutable or append-only.
- **New DTOs:** input and output, with validation rules.
- **New endpoints:** method, path, auth, minimum role, request DTO, response DTO.
- **New service functions:** inputs, outputs, business rules, events emitted.
- **New jobs/schedules:** trigger, inputs, retries, idempotency key.
- **Events:** name, payload, who listens.
- **Business rules:** every constraint the spec states, especially the ones it marks as enforced at the API (never UI-only).
- **Config / environment variables:** new keys.
- **Acceptance criteria:** copy them; each must map to at least one test.

Do not write code until this checklist is complete.

---

## Step 3 — Implement

Work in this order. Add nothing the feature spec does not ask for. Use the layout and patterns from Feature001 and the reference implementations in `ARCHITECTURE.md`.

**Documentation/governance-only features:** if the spec says no application code changes, skip 3.1–3.8 and write the specified documents. Steps 4–5 then mean "run the existing suite unchanged and confirm it passes". Step 6 still runs.

### 3.1 Schema and migration
- Add or extend models as the spec defines, with audit fields, soft delete where applicable, indexes, relations and unique constraints.
- Format the schema and create a migration with the commands from Feature001 ("migrate", "generate").
- **No database reachable?** Do not guess credentials or fabricate a connection. Run the commands that need no DB (format, generate), hand-write the migration SQL to match the schema, and tell the user to run the migrate command locally.

### 3.2 DTOs and validation
- Input DTOs (create, update, query filters) and output DTOs for every endpoint.
- Validate at the boundary. Never expose secrets, internal-only fields or personal data marked internal by the spec.

### 3.3 Repository layer
- All persistence goes through repositories. Services never touch the ORM client directly.
- Soft-delete-aware finders. A not-found case throws the standard not-found error.

### 3.4 Service layer
- Business rules live here, and only here.
- Read request context (user, request id) from the context service; do not thread it through every signature.
- Emit domain events after state changes, using the event base class from Feature001.
- Use the structured logger, never bare console output.
- Use the standard error classes from ENGINEERING_STANDARDS.

### 3.5 Controllers / routes
- Thin: validate DTO → call service → return the output DTO. The global interceptor builds the response envelope; never hand-roll it.
- Every endpoint declares auth and minimum role exactly as the spec's endpoint table says. Public endpoints are explicitly marked public.
- OpenAPI annotations on every endpoint.

### 3.6 Module wiring
- Register providers, controllers and listeners in the feature's module; register the module in the application root.
- Cross-module reactions use event listeners in the consuming module. Never reach into another module's repository. Avoid circular module imports (see ARCHITECTURE "Living conventions").

### 3.7 Jobs, schedules and workers (if the spec has them)
- Every job is idempotent, has a declared retry policy and logs a run record as the spec requires.
- Schedules come from config, never hard-coded.

### 3.8 Frontend (if applicable)
- Build against the design rules in the spec and the design tokens file named in Feature001. No raw colour values outside the tokens file.
- All user-facing strings come from the i18n catalogue. Every interactive element is a real button, link or input with a label.

If the feature is backend-only, write: "Backend-only feature. No frontend changes."

---

## Step 4 — Tests

Use the test commands from Feature001.

- **Unit:** every service method and business rule, including error paths. Target ≥80% coverage on the service layer.
- **Integration:** repository + database where the project has an integration setup.
- **E2E/API:** the full HTTP flow for each new endpoint, checking status codes, envelope shape and auth/role enforcement.
- **Module wiring smoke test:** the feature module resolves with its real dependencies (only the DB client stubbed).
- **Frontend:** component tests for new components; end-to-end tests for each user flow the spec lists.
- **External systems:** never hit live third-party sites or paid APIs in tests. Use recorded fixtures and mocks.

Every acceptance criterion maps to at least one named test. Do not move to Step 5 until all new tests pass.

---

## Step 5 — Regression check

Run the full suite with coverage.
- If an existing test fails, investigate and fix the cause.
- Never comment out or delete a test to make the suite pass. If a test is obsolete, stop and ask.

---

## Step 6 — Code quality (mandatory, never skip)

Run the lint, typecheck and format-check commands from Feature001. All must exit zero.
- Fix the cause; avoid disable comments. If one is truly needed, justify it in a comment on the same line.
- No untyped escapes (e.g. `any` in TypeScript, untyped `dict` in Python) unless the standards allow it.

---

## Step 7 — Update documentation (mandatory, never skip)

1. **Feature spec:** set Status → `Complete`, Last Updated → today, tick every acceptance criterion that is done (leave the others unticked and explain why in the status doc).
2. **`docs/API_SPEC.md`:** add every new endpoint (method, path, auth, minimum role, one-line description, request/response DTO names).
3. **`docs/DATA_MODEL.md`:** move each new model from "Planned" to "Implemented", with its fields table, indexes, relations and notes.
4. **`docs/ROADMAP.md`:** tick the feature.
5. **`docs/features/<Feature>_IMPLEMENTATION_STATUS.md`:** create it with this table:

   | Item | Status | Notes |
   |---|---|---|
   | Schema / migration | | |
   | DTOs | | |
   | Repositories | | |
   | Services | | |
   | Controllers / routes | | |
   | Jobs / schedules | | |
   | Frontend | | |
   | Unit tests | | count |
   | Integration tests | | count |
   | E2E tests | | count |
   | Lint / typecheck / format | | |
   | Docs updated | | |
   | Known gaps | | |

6. **`docs/status/status.md`:** add a row to Shipped Features; update test counts and quality status.
7. **`docs/ARCHITECTURE.md` → "Living conventions":** add any new pattern, reference file, gotcha or tool you established. This is where project-specific knowledge goes. **Only edit this file (Implement.md) if the workflow itself must change for every product.**
8. **ADR:** if you made a decision that a later feature must follow and no ADR covers it, add `docs/ADR/NNNN-<title>.md`.
9. **Slice report:** write `docs/reports/<Feature>/<KEY>-<n>.md` from `docs/reports/_TEMPLATE.md` (one report per logical slice, in the same PR), then run `node scripts/reports/build-index.mjs` to refresh the index and feature summary. Do not hand-edit `INDEX.md` or `SUMMARY.md` and do not regenerate any project-wide report. The independent review verdict is recorded as a PR comment (`node scripts/review/record.mjs`), never as a commit; the slice report links the PR.

---

## Step 8 — Final report

Keep it short: the details live in the slice report, so link it instead of repeating it. Output:

```markdown
## Implementation Report — <Feature>

### Summary
### Files created
### Files modified
### Endpoints added
| Method | Path | Auth | Min role | Description |
### Database changes
### Jobs / schedules added
### Test results
| Suite | Tests | Passed | Failed |
### Code quality
- Lint / Typecheck / Format
### Docs updated
### Acceptance criteria
- [x] / [ ] each criterion, with the test that covers it
### Known gaps / deferred items
```

---

## Checklist template

- [ ] Step 1: Load project context
- [ ] Step 2: Read feature spec
- [ ] Step 3: Implement
- [ ] Step 4: Tests
- [ ] Step 5: Regression check
- [ ] Step 6: Code quality
- [ ] Step 7: Update documentation
- [ ] Step 8: Final report
