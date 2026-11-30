"""Data-access layer.

Repositories own all SQLAlchemy query construction for a given aggregate, so
routers and services talk to the database through a small, typed, testable
surface instead of embedding ``select(...)`` statements inline. Each repository
is constructed with the request-scoped :class:`~sqlalchemy.ext.asyncio.AsyncSession`
and never commits — the session dependency remains the single transaction
boundary (see ``app/db/session.py``).
"""
