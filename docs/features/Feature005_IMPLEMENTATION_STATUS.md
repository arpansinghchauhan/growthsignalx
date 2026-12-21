# Feature005 implementation status

| Item | Status | Notes |
|---|---|---|
| Schema / migration | Done earlier | PR #41; no migration in GSX-29 |
| DTOs | Partial | intake, checklist, review queue and screen |
| Repositories | Partial | checklist, submitted intake, review |
| Services | Partial | submission, snapshot, checklist. review queue, lock, edit, verify (GSX-30). Publish gate, edition copies, corrections, tips: later stories |
| Controllers / routes | Partial | 8 of the §8 routes |
| Jobs / schedules | Partial | `intake.snapshot` |
| Frontend | Partial | `/admin/intake`, `/admin/checklist`, `/admin/queue`, `/admin/review/:id` |
| Unit tests | Passing | intake and review modules, admin pages |
| Integration tests | Passing | `test/intake.int-spec.ts`, `test/review.int-spec.ts` |
| E2E tests | Not started | Playwright flow belongs to GSX-32 |
| Lint / typecheck / format | Passing | |
| Docs updated | Done | |
| Known gaps | Open | Phone confirmations have no model (needs a migration) and no story; tips inbox waits for Feature006; the lock is released only by expiry; no quote positions are recorded, so the quote is shown beside the page rather than boxed on it; edition copies tab is GSX-31 |
