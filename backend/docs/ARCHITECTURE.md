# Backend architecture

A modular monolith (FastAPI + async SQLAlchemy 2.0). Two cohabiting domains live
behind one app and one database:

- **CMS** (`app/api/…`) — the content that powers the public website + admin.
- **Marketplace** (`app/marketplace/…`) — bookings, dispatch, payments, support
  (tables prefixed `mp_`).

## Layering

Request flow, outermost to innermost:

```
HTTP → middleware → router → service → repository → model (DB)
                      │         │          │
                   schema    domain     SQLAlchemy
                 (pydantic)   rules      queries
```

| Layer | Where | Responsibility |
|-------|-------|----------------|
| Middleware | `app/core/middleware.py` | Security headers; per-request correlation id (`X-Request-ID`) + access logging. |
| Routers / controllers | `app/api/routers/`, `app/marketplace/routers/` | HTTP shape only: parse/validate request, call a service/repository, serialize the response. No raw SQL. |
| Schemas | `app/schemas/`, `app/marketplace/schemas.py` | Pydantic request/response models — the **external contract**. |
| Serializers | `app/api/serializers.py`, `app/marketplace/serialize.py` | model → response-schema mapping, shared by admin + public. |
| Services | `app/services/`, `app/marketplace/{finance,dispatch,support}.py` | Application/domain rules: money + append-only ledger, booking state machine + dispatch, idempotency, transactions, notifications, audit. |
| Repositories | `app/repositories/`, `app/marketplace/repositories.py` | **All** query construction for an aggregate. Extend `BaseRepository` (get / get_or_404 / count / paginate / add / delete). Never commit. |
| Models | `app/models/`, `app/marketplace/models.py` | SQLAlchemy mapped classes. |

## Cross-cutting conventions

- **Transactions.** `get_session` (`app/db/session.py`) is the single transaction
  boundary: it commits on success and rolls back on any exception. Services and
  repositories only `flush()`; routers never call `commit()`.
- **Errors.** Raise the domain exceptions in `app/core/errors.py`
  (`NotFoundError`, `ForbiddenError`, `ConflictError`, `APIError`, …). The
  registered handlers render one envelope —
  `{"error": {code, message, details, request_id}}` — with the correct status
  and never leak internals in production.
- **Pagination.** List endpoints use `page_params(...)` + `BaseRepository.paginate`
  (`app/core/pagination.py`); the external `page` / `page_size` params and the
  `Page` response shape are unchanged.
- **Authorization.** CMS admin routes depend on `require_admin`; marketplace
  staff routes on `require_staff(<roles>)` with DB-resolved roles — never trusting
  the JWT body.
- **Money.** Integer paise only; the ledger is append-only; payments become
  `paid` only via a signed, idempotent webhook (`finance.record_paid`).
- **Concurrency.** Operations that must not double-apply (payment capture, refund,
  payout, booking acceptance) take a `SELECT … FOR UPDATE` row lock and re-check
  state under it. Exercised by the PostgreSQL concurrency tests in CI.

## Testing

`pytest` runs on SQLite locally and on PostgreSQL + PostGIS in CI (the geo and
concurrency tests only have teeth on Postgres). `tests/test_contracts.py` locks
the externally-visible response shapes so internal refactors can't silently
change the API.
