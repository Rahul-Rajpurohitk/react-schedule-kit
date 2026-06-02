# react-schedule-kit — backend (FastAPI)

A portable FastAPI implementation of the `/calendar/*` contract the frontend
expects. Drop it into any FastAPI + async SQLAlchemy app.

## Files
- `calendar_router.py` — all endpoints (`APIRouter`, no prefix — mount where you like)
- `calendar_event.py` — `CalendarEvent` SQLAlchemy model (scheduled events)
- `calendar_features.py` — the feature/domain catalog used by `/features`
- `migration_calendar_events.py` — Alembic migration for the `calendar_events` table

## Wire it up

```python
from fastapi import FastAPI
from backend.calendar_router import router as calendar_router

app = FastAPI()
app.include_router(calendar_router, prefix="/api")   # → /api/calendar/*
```

### Dependencies you must provide
The router imports two DI hooks (adapt the import paths to your project):

```python
from src.api.auth import get_current_user_id      # -> returns the user's UUID
from src.config.database import get_db             # -> yields an AsyncSession
```

Point those at your auth + async SQLAlchemy session. Then run
`migration_calendar_events.py` (or create the `calendar_events` table from
`calendar_event.py`).

## Endpoints

**Scheduled events (core — backed by `calendar_event.py`, fully portable):**
- `POST   /calendar/scheduled` · `GET /calendar/scheduled` · `GET /calendar/scheduled/{id}`
- `PATCH  /calendar/scheduled/{id}` · `DELETE /calendar/scheduled/{id}`
- `POST   /calendar/scheduled/{id}/complete`
- `GET    /calendar/agenda` · `GET /calendar/upcoming` · `GET /calendar/day`
- `GET    /calendar/export.ics` (iCalendar feed)
- `GET    /calendar/link-search` (entity link search)
- `GET    /calendar/features`

**Activity-derived views (optional):**
`GET /calendar/events`, `/stats`, `/recent`, `/month-stats`, `/streak`,
`/compare-months`, `/auto-suggestions` aggregate from a host **activity log**
(`SystemActivityLog` in the original app). If you don't have an activity table,
either:
1. stub these to read from `calendar_events` only, or
2. point them at your own activity/audit table (swap the `SystemActivityLog`
   import + queries).

The core scheduled-event CRUD + agenda + upcoming + export.ics work off the
`CalendarEvent` model alone — no activity log required.

## Not on FastAPI?
`calendar_router.py` is a precise, readable spec of the request/response shapes
the frontend hooks use. Reimplement the same routes on any stack and the
frontend works unchanged.
