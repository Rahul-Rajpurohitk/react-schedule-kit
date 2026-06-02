# react-schedule-kit

A **plug-and-play calendar / scheduling feature for React** — extracted as a
standalone, customizable module so you can drop it into any app. Schedule +
agenda + today views, a rich event composer, entity linking, streaks & stats,
and a **portable FastAPI backend** included.

> This is a clean clone of the calendar feature only — not a whole app. Wire it
> to your backend, theme it with the Tailwind preset, and ship.

---

## What's inside

**Frontend (`src/`)**
- `Calendar` — the full page (month/week/day schedule, agenda, today panel, composer)
- `ScheduleView`, `AgendaView`, `TodayPanel` — compose your own layout
- `EventComposer` — create/edit events with reminders, location, notes, entity links
- `QuickActionMenu`, `SuggestionsDrawer`, `EntityLinker`, `EventEntityBadge`
- `useCalendar*` hooks — events, stats, month grid, day detail, streaks, compare, link search
- Configurable HTTP client (`configureCalendarApi`)
- Design tokens (`styles.css`) + a Tailwind preset (`tailwind-preset.cjs`)

**Backend (`backend/`)** — portable, drop into any FastAPI app
- `calendar_router.py` — all `/calendar/*` endpoints
- `calendar_event.py` — SQLAlchemy model
- `calendar_features.py` — feature/domain catalog
- `migration_calendar_events.py` — Alembic migration

---

## Install

```bash
npm install react-schedule-kit
# peer deps (you almost certainly already have these):
npm install react react-dom react-router-dom @tanstack/react-query
```

## Quick start (3 steps)

**1. Point it at your backend** (once, at startup):

```ts
import { configureCalendarApi } from "react-schedule-kit";

configureCalendarApi({ baseURL: "https://api.myapp.com" });
// or: configureCalendarApi({ axiosInstance: myAxios });  // reuse your auth
```

**2. Add the styles + Tailwind preset.**

```ts
import "react-schedule-kit/styles.css";   // design tokens + calendar styles
```

```js
// tailwind.config.js
module.exports = {
  presets: [require("react-schedule-kit/tailwind-preset")],
  content: [
    "./src/**/*.{ts,tsx}",
    "./node_modules/react-schedule-kit/dist/**/*.{js,mjs}",
  ],
};
```

**3. Render it** (inside your `QueryClientProvider` + a router):

```tsx
import { Calendar } from "react-schedule-kit";

export default function CalendarRoute() {
  return <Calendar />;
}
```

That's it — full calendar, talking to your API.

---

## Customize

| Want to… | How |
|---|---|
| Use your own API base / auth | `configureCalendarApi({ baseURL })` or `{ axiosInstance }` |
| Re-theme | Override the CSS variables in `styles.css` (`--card`, `--primary`, `--muted-foreground`, …) — it's standard shadcn/Tailwind tokens |
| Build your own layout | Import `ScheduleView` / `AgendaView` / `TodayPanel` / `EventComposer` directly |
| Change data shape | The hooks live in `src/api/queries/useCalendar.ts` — fork or wrap them |
| Link events to your entities | See **Entity linking** below |

### Entity linking
`EntityLinker` / `EventEntityBadge` link events to your domain objects (jobs,
contacts, companies, …). They search via `GET /calendar/link-search` and render
links with `react-router-dom`. To adapt: point the search endpoint at your data,
and adjust the badge's target routes in `EventEntityBadge.tsx`.

---

## Backend (FastAPI)

```python
# main.py
from fastapi import FastAPI
from backend.calendar_router import router as calendar_router

app = FastAPI()
app.include_router(calendar_router, prefix="/api")   # → /api/calendar/*
```

- Provide a `get_current_user_id` dependency + an async SQLAlchemy session (the
  router expects the same DI hooks documented in `backend/README.md`).
- Run the migration (`migration_calendar_events.py`) to create the
  `calendar_events` table.
- Not on FastAPI? The router is a clean reference for the `/calendar/*` contract
  the frontend expects — reimplement it on any stack.

See **`backend/README.md`** for the full endpoint list + wiring.

---

## Peer dependencies

`react` ≥18 · `react-dom` ≥18 · `react-router-dom` ≥6 · `@tanstack/react-query` ≥5
(+ Tailwind CSS in your app).

## Build from source

```bash
npm install
npm run build      # → dist/ (esm + cjs + d.ts)
npm run typecheck
```

## License
MIT
