# Engineering Standards

Binding rules for every feature. If a rule must change, write an ADR first.
Stack-specific details (exact libraries, commands) are in `docs/features/Feature001.md`. This file states the rules.

## 1. Layering and dependency direction

```
apps/api/src/
  core/      platform plumbing: config, logging, request context, errors, response envelope, database, events, i18n, auth guards
  shared/    reusable DTO bases, utilities (formatting, Hindi helpers), no business logic
  modules/   one folder per business domain
apps/web/    Next.js public site + /admin
```

- `modules/*` may import `core/*` and `shared/*`. `core` and `shared` never import `modules`.
- A module never imports another module's repository or Prisma models. Use the other module's exported service, or react to its events.
- Inside a module: `controller → service → repository → Prisma`. No skipping layers. No Prisma in services or controllers.
- No circular module imports. If two modules need each other, one of them reacts through events.

**Module layout:**
```
modules/<domain>/
  <domain>.module.ts
  controllers/  services/  repositories/  dto/  events/  listeners/  jobs/  tests/
```

## 2. Configuration
- `process.env` is read only inside `core/config`. Everything else injects typed config.
- Every variable is listed in `.env.example` with a comment.
- Behaviour that may change (schedules, weights, thresholds, feature flags) lives in config files under `config/`, not in code.

## 3. Errors and API shape
- All responses use the envelope `{ success, message, data, meta }` built by the global interceptor. Never hand-build it.
- Errors use the global exception filter and the app's exception classes, each with a stable machine `code` (e.g. `RECORD_PUBLISH_GATE_FAILED`). Codes are listed in `docs/API_SPEC.md`.
- Paginated lists return `data: { items, total, page, limit }`.
- Validation happens at the boundary (DTO validation) and again in the service for business rules.

## 4. Auth and authorisation
- Every endpoint is auth-required by default. Public endpoints are explicitly marked `@Public()`.
- Roles: `admin`, `editor`, `viewer`. Each endpoint declares its minimum role.
- Business gates (e.g. the publish gate) are enforced in the service and API, never only in the UI.

## 5. Data and persistence
- Every mutable model has `createdAt`, `updatedAt`, `createdBy`, `updatedBy`. Soft delete with `deletedAt` unless the model is declared immutable or append-only.
- Immutable/append-only models (archived documents, audit log, versions, corrections, fetch runs) never get updated or deleted in place.
- All times are stored in UTC and displayed in Asia/Kolkata.
- Hindi text is stored as Unicode NFC.

## 6. Events
- Event names follow `<module>.<entity>.<pastTenseVerb>`, e.g. `records.record.published`.
- Events extend the core `DomainEvent` base and carry ids, not whole entities.
- Listeners are idempotent.

## 7. Jobs
- Jobs run in the worker process, never in the HTTP process.
- Every job is idempotent (it has a natural or explicit idempotency key), has a declared retry policy, and writes a run record where the spec requires one.

## 8. Logging and observability
- Use the structured logger (JSON), which includes the request or job trace id. No `console.*` in committed code.
- Never log secrets, tokens, full documents or personal data.

## 9. Security and privacy
- Secrets only come from environment variables; nothing secret is committed.
- Personal data about private individuals never reaches a public response. Tests enforce it (see Feature004/006).
- Outbound HTTP to third-party sites always verifies TLS. No captcha or login bypass, ever (ADR-0004).

## 10. Product rules that are also engineering rules
The non-negotiable rules in `docs/features/Feature001.md` §2 are binding. In code, that means:
- publish only with a Tier A/B source attached (ADR-0003)
- human verification of every required field before approval (ADR-0003, ADR-0007)
- no personal data on public pages
- no political content in v1
- the `ELECTION_SILENCE` switch

## 11. Testing
- Every acceptance criterion maps to a named test.
- Unit tests for every service rule, with ≥80% coverage on services.
- API tests check status codes, envelope shape and role enforcement.
- Never call live third-party sites or paid APIs in tests: use fixtures under `tests/fixtures/` and mocks.
- Never delete or skip a failing test to make the suite pass.

## 12. Frontend
- Design tokens live in one file (named in Feature001). No raw colours or font sizes elsewhere.
- All UI strings come from i18n catalogues (`hi` default, `en`).
- Every interactive element is a real `button`, `a` or `input` with a label; contrast ≥4.5:1; touch targets ≥44 px.

## 13. AI-assisted development and AI features
- Claude implements features through `docs/Implement.md`, one feature at a time.
- Prompts used by the product are files, versioned by filename. Each AI output stores the prompt version and model name.
- AI output that becomes a public fact must carry evidence (page + quote) and pass human verification.
- New AI behaviour ships with an eval set and recorded results.

## 14. Git
- Branch per feature: `feature/FeatureNNN-short-name`.
- Conventional Commits (`feat:`, `fix:`, `docs:`, `chore:`, `test:`).
- CI must be green before merge.
