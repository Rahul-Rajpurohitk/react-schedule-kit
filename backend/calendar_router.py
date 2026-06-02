"""API routes for the calendar/activity system."""

from __future__ import annotations

import uuid as uuid_mod
from collections import defaultdict
from datetime import datetime, timedelta, timezone

import structlog
from fastapi import APIRouter, Depends, Query
from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import AsyncSession

from src.api.auth import get_current_user_id
from src.config.database import get_db
from src.constants.calendar_features import (
    DOMAINS, FEATURES, domain_to_dict, feature_for, feature_to_dict, weight_for,
)
from src.models.activity import SystemActivityLog

log = structlog.get_logger()
router = APIRouter()

VALID_CATEGORIES = {
    "discovery", "scoring", "application", "outreach",
    "contact", "pipeline", "system",
}

# ── Point weights per event type/category ─────────────────────────────
# Surfaces the highest-value outcomes in the calendar day cells.
# application > outreach > contact > scoring > discovery > system noise.
# Specific event_type overrides beat the category default.
_EVENT_TYPE_WEIGHTS: dict[str, int] = {
    # Applications
    "application_submitted": 10,
    "application_succeeded": 10,
    "application_flagged": 5,
    "application_failed": 2,
    "application_manual_required": 4,
    # Outreach
    "outreach_sent": 2,
    "outreach_reply_received": 8,
    "outreach_opened": 1,
    "outreach_clicked": 2,
    # Contacts
    "contact_enriched": 3,
    "contact_discovered": 2,
    # Scoring
    "scoring_run_completed": 2,
    "job_scored": 1,
    # Discovery
    "job_discovered": 1,
    "scrape_run_completed": 2,
    # System
    "pipeline_cycle_completed": 3,
    "pipeline_error": 1,
}

_CATEGORY_WEIGHTS: dict[str, int] = {
    "application": 8,
    "outreach": 2,
    "contact": 3,
    "scoring": 1,
    "discovery": 1,
    "pipeline": 3,
    "system": 1,
}


def _weight_for(event_type: str | None, event_category: str | None) -> int:
    """Return the point weight for an event. Type-specific wins over category default."""
    if event_type and event_type in _EVENT_TYPE_WEIGHTS:
        return _EVENT_TYPE_WEIGHTS[event_type]
    if event_category and event_category in _CATEGORY_WEIGHTS:
        return _CATEGORY_WEIGHTS[event_category]
    return 1


def _row_to_dict(row: SystemActivityLog) -> dict:
    return {
        "id": str(row.id),
        "event_category": row.event_category,
        "event_type": row.event_type,
        "title": row.title,
        "description": row.description,
        "metadata": row.event_metadata,
        "related_entity_type": row.related_entity_type,
        "related_entity_id": str(row.related_entity_id) if row.related_entity_id else None,
        "occurred_at": row.occurred_at.isoformat(),
        "is_backfilled": row.is_backfilled,
    }


# ── Events listing ────────────────────────────────────────────────────

@router.get("/events")
async def get_calendar_events(
    start: str = Query(..., description="ISO date/datetime for range start"),
    end: str = Query(..., description="ISO date/datetime for range end"),
    category: str | None = Query(None),
    limit: int = Query(500, ge=1, le=2000),
    session: AsyncSession = Depends(get_db),
    user_id: uuid_mod.UUID = Depends(get_current_user_id),
):
    """Return activity events for the given date range."""
    start_dt = datetime.fromisoformat(start)
    end_dt = datetime.fromisoformat(end)

    query = (
        select(SystemActivityLog)
        .where(
            SystemActivityLog.user_id == user_id,
            SystemActivityLog.occurred_at >= start_dt,
            SystemActivityLog.occurred_at <= end_dt,
        )
        .order_by(SystemActivityLog.occurred_at.desc())
        .limit(limit)
    )
    if category and category in VALID_CATEGORIES:
        query = query.where(SystemActivityLog.event_category == category)

    rows = (await session.execute(query)).scalars().all()
    return {"events": [_row_to_dict(r) for r in rows], "count": len(rows)}


# ── Category stats ────────────────────────────────────────────────────

@router.get("/stats")
async def get_calendar_stats(
    start: str = Query(...),
    end: str = Query(...),
    session: AsyncSession = Depends(get_db),
    user_id: uuid_mod.UUID = Depends(get_current_user_id),
):
    """Category-level counts for a date range."""
    start_dt = datetime.fromisoformat(start)
    end_dt = datetime.fromisoformat(end)

    rows = (
        await session.execute(
            select(
                SystemActivityLog.event_category,
                func.count().label("count"),
            )
            .where(
                SystemActivityLog.user_id == user_id,
                SystemActivityLog.occurred_at >= start_dt,
                SystemActivityLog.occurred_at <= end_dt,
            )
            .group_by(SystemActivityLog.event_category)
        )
    ).all()

    by_category = {r.event_category: r.count for r in rows}
    return {
        "by_category": by_category,
        "total": sum(by_category.values()),
    }


# ── Recent activity feed ──────────────────────────────────────────────

@router.get("/recent")
async def get_recent_activity(
    limit: int = Query(20, ge=1, le=100),
    category: str | None = Query(None),
    session: AsyncSession = Depends(get_db),
    user_id: uuid_mod.UUID = Depends(get_current_user_id),
):
    """Most recent activity events (for sidebar feed)."""
    query = (
        select(SystemActivityLog)
        .where(SystemActivityLog.user_id == user_id)
        .order_by(SystemActivityLog.occurred_at.desc())
        .limit(limit)
    )
    if category and category in VALID_CATEGORIES:
        query = query.where(SystemActivityLog.event_category == category)

    rows = (await session.execute(query)).scalars().all()
    return {"events": [_row_to_dict(r) for r in rows]}


# ── Month-grid aggregation ────────────────────────────────────────────
#
# Returns one row per day for a calendar month, pre-aggregated on the server
# with per-day weighted score, per-category counts, and the top-3 events
# ranked by point weight.  Powers the month grid's heatmap + cell chips.

@router.get("/month-stats")
async def get_month_stats(
    year: int = Query(..., ge=2000, le=2100),
    month: int = Query(..., ge=1, le=12),
    session: AsyncSession = Depends(get_db),
    user_id: uuid_mod.UUID = Depends(get_current_user_id),
):
    """Per-day activity aggregation for a month, point-weighted.

    Response shape::

        {
            "year": 2026, "month": 4,
            "month_total": 812,                  # sum of all day scores
            "month_by_category": {"application": 120, ...},
            "peak_day": "2026-04-18",            # highest-scoring day
            "peak_score": 48,
            "active_days": 17,                   # days with at least one event
            "days": [
                {
                    "date": "2026-04-01",
                    "score": 22,                  # point-weighted total
                    "event_count": 8,
                    "by_category": {"application": 3, "discovery": 5},
                    "top_events": [
                        {"title": "...", "category": "...",
                         "event_type": "...", "weight": 10, "occurred_at": "..."}
                    ]
                },
                ...
            ]
        }
    """
    # Month boundaries
    start_dt = datetime(year, month, 1, tzinfo=timezone.utc)
    if month == 12:
        end_dt = datetime(year + 1, 1, 1, tzinfo=timezone.utc)
    else:
        end_dt = datetime(year, month + 1, 1, tzinfo=timezone.utc)

    query = (
        select(SystemActivityLog)
        .where(
            SystemActivityLog.user_id == user_id,
            SystemActivityLog.occurred_at >= start_dt,
            SystemActivityLog.occurred_at < end_dt,
        )
        .order_by(SystemActivityLog.occurred_at.asc())
    )

    rows = (await session.execute(query)).scalars().all()

    # Bucket per day with FEATURE-level breakdown (not just category).
    # Each day tracks score + event_count + per-feature counts + per-domain counts
    # + top events ranked by point weight.  Powers the calendar's day cells AND
    # the per-feature sparkline streams in the hero.
    per_day: dict[str, dict] = defaultdict(
        lambda: {
            "score": 0,
            "event_count": 0,
            "by_category": defaultdict(int),    # legacy — kept for compat
            "by_feature": defaultdict(int),     # NEW — feature.code → count
            "by_domain": defaultdict(int),      # NEW — domain.code → count
            "events": [],
        }
    )
    month_by_category: dict[str, int] = defaultdict(int)
    month_by_feature: dict[str, int] = defaultdict(int)
    month_by_domain: dict[str, int] = defaultdict(int)
    # Per-feature weighted score for the month (drives Top Features card)
    month_score_by_feature: dict[str, int] = defaultdict(int)

    for row in rows:
        date_key = row.occurred_at.date().isoformat()
        feat = feature_for(row.event_type, row.event_category)
        weight = feat.weight if feat else _weight_for(row.event_type, row.event_category)

        bucket = per_day[date_key]
        bucket["score"] += weight
        bucket["event_count"] += 1
        bucket["by_category"][row.event_category] += 1
        if feat:
            bucket["by_feature"][feat.code] += 1
            bucket["by_domain"][feat.domain] += 1
        bucket["events"].append(
            {
                "title": row.title,
                "category": row.event_category,
                "event_type": row.event_type,
                "weight": weight,
                "occurred_at": row.occurred_at.isoformat(),
                "feature_code": feat.code if feat else None,
                "domain_code": feat.domain if feat else None,
                "related_entity_type": row.related_entity_type,
                "related_entity_id": (
                    str(row.related_entity_id) if row.related_entity_id else None
                ),
            }
        )
        month_by_category[row.event_category] += 1
        if feat:
            month_by_feature[feat.code] += 1
            month_by_domain[feat.domain] += 1
            month_score_by_feature[feat.code] += weight

    # Fill every day of the month (even empty ones) so the frontend can render
    # a complete grid without gap-filling logic.
    days: list[dict] = []
    cursor = start_dt
    peak_day, peak_score = None, 0
    active_days = 0
    while cursor < end_dt:
        date_key = cursor.date().isoformat()
        bucket = per_day.get(date_key)
        if bucket:
            active_days += 1
            # Top 3 events by (weight desc, occurred_at desc)
            bucket["events"].sort(
                key=lambda e: (e["weight"], e["occurred_at"]), reverse=True
            )
            top_events = bucket["events"][:3]
            if bucket["score"] > peak_score:
                peak_day, peak_score = date_key, bucket["score"]
            days.append(
                {
                    "date": date_key,
                    "score": bucket["score"],
                    "event_count": bucket["event_count"],
                    "by_category": dict(bucket["by_category"]),
                    "by_feature": dict(bucket["by_feature"]),
                    "by_domain": dict(bucket["by_domain"]),
                    "top_events": top_events,
                }
            )
        else:
            days.append(
                {
                    "date": date_key,
                    "score": 0,
                    "event_count": 0,
                    "by_category": {},
                    "by_feature": {},
                    "by_domain": {},
                    "top_events": [],
                }
            )
        cursor = cursor + timedelta(days=1)

    month_total = sum(d["score"] for d in days)

    # ── Per-feature week sparklines ───────────────────────────────────
    # Bucket each day's per-feature counts into ISO weeks (1..6 weeks per
    # month). Frontend renders these as 1px-tall sparklines under each
    # feature row in the hero — visualizing momentum across the month.
    weeks_index: dict[str, list[int]] = defaultdict(list)
    for d in days:
        wk = datetime.fromisoformat(d["date"]).isocalendar().week
        weeks_index[str(wk)].append(d["score"])
    week_keys = sorted(weeks_index.keys(), key=int)

    feature_streams: dict[str, list[int]] = {}
    for feat in FEATURES:
        # Sum this feature's daily counts grouped by week
        per_week = []
        for wk_str in week_keys:
            wk = int(wk_str)
            wk_total = 0
            for d in days:
                if datetime.fromisoformat(d["date"]).isocalendar().week == wk:
                    wk_total += d["by_feature"].get(feat.code, 0)
            per_week.append(wk_total)
        # Only include features that fired at least once
        if sum(per_week) > 0:
            feature_streams[feat.code] = per_week

    # Pick the dominant feature (highest weighted score this month)
    top_features = sorted(
        month_score_by_feature.items(), key=lambda kv: kv[1], reverse=True
    )[:5]

    return {
        "year": year,
        "month": month,
        "month_total": month_total,
        "month_by_category": dict(month_by_category),
        "month_by_feature": dict(month_by_feature),       # NEW
        "month_by_domain": dict(month_by_domain),         # NEW
        "month_score_by_feature": dict(month_score_by_feature),  # NEW
        "top_features": [{"code": c, "score": s} for c, s in top_features],  # NEW
        "feature_streams": feature_streams,               # NEW — per-feature week trends
        "week_count": len(week_keys),                     # NEW
        "peak_day": peak_day,
        "peak_score": peak_score,
        "active_days": active_days,
        "days": days,
    }


# ── Feature catalog ───────────────────────────────────────────────────
#
# Returns the full taxonomy (domains + features) so the frontend can render
# the hierarchical filter rail, sparkline labels, and deep-link routes
# without hard-coding the structure.

@router.get("/features")
async def get_calendar_features():
    """Static catalog: domains + features with deep-link routes + colors."""
    return {
        "domains": [domain_to_dict(d) for d in DOMAINS],
        "features": [feature_to_dict(f) for f in FEATURES],
    }


# ── Single-day detail ─────────────────────────────────────────────────

@router.get("/day")
async def get_day_detail(
    date: str = Query(..., description="ISO date e.g. 2026-04-18"),
    session: AsyncSession = Depends(get_db),
    user_id: uuid_mod.UUID = Depends(get_current_user_id),
):
    """Full event list for a specific day + hourly histogram + entity lookups.

    Each event is enriched with:
      • feature metadata (domain, color, icon) resolved from the taxonomy
      • a deep_link — points at the live entity (job/post/batch/contact/app)
        based on related_entity_type; falls back to the feature's screen link
      • entity_label — human-readable name we looked up (e.g., job title,
        company name) so the row reads as "Applied to Senior SWE @ Stripe"
        instead of the raw event_type string
    Also returns hour_histogram[0..23] — the per-hour event count used by
    the day-detail panel to plot a time-of-day bar strip.
    """
    try:
        day = datetime.fromisoformat(date).date()
    except ValueError:
        return {
            "date": date, "events": [], "score": 0, "by_category": {},
            "hour_histogram": [0] * 24, "by_feature": {}, "by_domain": {},
        }

    start_dt = datetime.combine(day, datetime.min.time(), tzinfo=timezone.utc)
    end_dt = start_dt + timedelta(days=1)

    rows = (await session.execute(
        select(SystemActivityLog).where(
            SystemActivityLog.user_id == user_id,
            SystemActivityLog.occurred_at >= start_dt,
            SystemActivityLog.occurred_at < end_dt,
        ).order_by(SystemActivityLog.occurred_at.desc())
    )).scalars().all()

    # ── Entity resolution ─────────────────────────────────────────────
    # Collect related_entity_ids per type so we can do one batched query
    # per table instead of N row-by-row lookups. Enriches the per-event
    # dict with a human label + deep-link URL.
    entity_ids_by_type: dict[str, set[uuid_mod.UUID]] = defaultdict(set)
    for r in rows:
        if r.related_entity_type and r.related_entity_id:
            entity_ids_by_type[r.related_entity_type].add(r.related_entity_id)

    entity_labels: dict[tuple[str, uuid_mod.UUID], dict] = {}

    if entity_ids_by_type.get("job"):
        from src.models.job import Job as _Job
        from src.models.company import Company as _Company
        q = (await session.execute(
            select(_Job.id, _Job.title, _Company.name.label("company"))
            .join(_Company, _Job.company_id == _Company.id, isouter=True)
            .where(_Job.id.in_(entity_ids_by_type["job"]))
        )).all()
        for r in q:
            label = r.title + (f" — {r.company}" if r.company else "")
            entity_labels[("job", r.id)] = {
                "label": label, "link": f"/jobs/{r.id}",
            }

    if entity_ids_by_type.get("application"):
        from src.models.application import Application as _App
        from src.models.job import Job as _Job
        from src.models.company import Company as _Company
        q = (await session.execute(
            select(_App.id, _Job.title, _Company.name.label("company"))
            .join(_Job, _App.job_id == _Job.id, isouter=True)
            .join(_Company, _Job.company_id == _Company.id, isouter=True)
            .where(_App.id.in_(entity_ids_by_type["application"]))
        )).all()
        for r in q:
            label = (r.title or "Application") + (f" @ {r.company}" if r.company else "")
            entity_labels[("application", r.id)] = {
                "label": label, "link": f"/applications/{r.id}",
            }

    if entity_ids_by_type.get("batch"):
        from src.models.outreach import Batch as _Batch
        q = (await session.execute(
            select(_Batch.id, _Batch.name, _Batch.source)
            .where(_Batch.id.in_(entity_ids_by_type["batch"]))
        )).all()
        for r in q:
            entity_labels[("batch", r.id)] = {
                "label": r.name,
                "link": f"/outreach?view=campaigns&batch={r.id}",
            }

    if entity_ids_by_type.get("contact"):
        from src.models.contact import Contact as _Contact
        q = (await session.execute(
            select(_Contact.id, _Contact.name, _Contact.title)
            .where(_Contact.id.in_(entity_ids_by_type["contact"]))
        )).all()
        for r in q:
            lbl = r.name or "Contact"
            if r.title:
                lbl += f" · {r.title}"
            entity_labels[("contact", r.id)] = {
                "label": lbl, "link": f"/contacts?id={r.id}",
            }

    if entity_ids_by_type.get("post"):
        from src.models.linkedin_post import LinkedInPost as _Post
        q = (await session.execute(
            select(_Post.id, _Post.author_name)
            .where(_Post.id.in_(entity_ids_by_type["post"]))
        )).all()
        for r in q:
            entity_labels[("post", r.id)] = {
                "label": r.author_name or "Hiring post",
                "link": f"/posts?id={r.id}",
            }

    if entity_ids_by_type.get("resume"):
        # No dedicated resume detail page; jump to the Resume screen.
        for rid in entity_ids_by_type["resume"]:
            entity_labels[("resume", rid)] = {"label": "Resume", "link": "/resumes"}

    # ── Build enriched event list ──
    events: list[dict] = []
    total_score = 0
    by_category: dict[str, int] = defaultdict(int)
    by_feature: dict[str, int] = defaultdict(int)
    by_domain: dict[str, int] = defaultdict(int)
    hour_histogram: list[int] = [0] * 24

    for r in rows:
        feat = feature_for(r.event_type, r.event_category)
        w = feat.weight if feat else _weight_for(r.event_type, r.event_category)
        total_score += w
        by_category[r.event_category] += 1
        if feat:
            by_feature[feat.code] += 1
            by_domain[feat.domain] += 1
        hour_histogram[r.occurred_at.hour] += 1

        entity_info: dict | None = None
        if r.related_entity_type and r.related_entity_id:
            entity_info = entity_labels.get((r.related_entity_type, r.related_entity_id))

        base = _row_to_dict(r)
        events.append({
            **base,
            "weight": w,
            "feature_code": feat.code if feat else None,
            "feature_label": feat.label if feat else None,
            "feature_icon": feat.icon if feat else None,
            "feature_color": feat.color if feat else None,
            "domain_code": feat.domain if feat else None,
            "entity_label": entity_info["label"] if entity_info else None,
            "deep_link": entity_info["link"] if entity_info else (feat.deep_link if feat else None),
        })

    events.sort(key=lambda e: (e["weight"], e["occurred_at"]), reverse=True)

    return {
        "date": day.isoformat(),
        "score": total_score,
        "event_count": len(events),
        "by_category": dict(by_category),
        "by_feature": dict(by_feature),
        "by_domain": dict(by_domain),
        "hour_histogram": hour_histogram,
        "events": events,
    }


# ── Streak: consecutive active days (most-recent-first) ───────────────
#
# "Active" = at least one event in the day. Returns the streak length
# ending today and the longest streak in the supplied window so the
# user can see consistency at a glance.

@router.get("/streak")
async def get_streak(
    days: int = Query(90, ge=7, le=365, description="Look-back window"),
    session: AsyncSession = Depends(get_db),
    user_id: uuid_mod.UUID = Depends(get_current_user_id),
):
    today = datetime.now(timezone.utc).date()
    start = today - timedelta(days=days)

    rows = (await session.execute(
        select(
            func.date(SystemActivityLog.occurred_at).label("d"),
            func.count().label("n"),
        )
        .where(
            SystemActivityLog.user_id == user_id,
            SystemActivityLog.occurred_at >= datetime.combine(start, datetime.min.time(), tzinfo=timezone.utc),
        )
        .group_by(func.date(SystemActivityLog.occurred_at))
    )).all()
    active_dates: set = {r.d for r in rows}

    # Current streak — count backwards from today
    current = 0
    cursor = today
    while cursor in active_dates:
        current += 1
        cursor = cursor - timedelta(days=1)

    # Longest streak in the window
    longest = 0
    run = 0
    cursor = start
    while cursor <= today:
        if cursor in active_dates:
            run += 1
            longest = max(longest, run)
        else:
            run = 0
        cursor = cursor + timedelta(days=1)

    return {
        "current": current,
        "longest": longest,
        "active_days": len(active_dates),
        "window_days": days,
    }


# ── Compare: this month vs previous month per feature ─────────────────
#
# Surfaces momentum on the Feature Streams row — "up 30%, down 5%" style
# chips next to each feature. Same weighting as /month-stats.

@router.get("/compare-months")
async def compare_months(
    year: int = Query(..., ge=2000, le=2100),
    month: int = Query(..., ge=1, le=12),
    session: AsyncSession = Depends(get_db),
    user_id: uuid_mod.UUID = Depends(get_current_user_id),
):
    def _month_bounds(y: int, m: int) -> tuple[datetime, datetime]:
        s = datetime(y, m, 1, tzinfo=timezone.utc)
        e = datetime(y + 1, 1, 1, tzinfo=timezone.utc) if m == 12 else datetime(y, m + 1, 1, tzinfo=timezone.utc)
        return s, e

    prev_year, prev_month = (year - 1, 12) if month == 1 else (year, month - 1)
    cur_s, cur_e = _month_bounds(year, month)
    prev_s, prev_e = _month_bounds(prev_year, prev_month)

    async def _feature_scores(start: datetime, end: datetime) -> dict[str, int]:
        rows = (await session.execute(
            select(SystemActivityLog.event_type, SystemActivityLog.event_category)
            .where(
                SystemActivityLog.user_id == user_id,
                SystemActivityLog.occurred_at >= start,
                SystemActivityLog.occurred_at < end,
            )
        )).all()
        acc: dict[str, int] = defaultdict(int)
        for et, ec in rows:
            feat = feature_for(et, ec)
            if feat:
                acc[feat.code] += feat.weight
        return dict(acc)

    cur = await _feature_scores(cur_s, cur_e)
    prev = await _feature_scores(prev_s, prev_e)

    # Per-feature delta — absolute + % change. None when prev was zero.
    deltas: dict[str, dict] = {}
    codes = set(cur) | set(prev)
    for code in codes:
        c = cur.get(code, 0)
        p = prev.get(code, 0)
        pct: float | None = None
        if p > 0:
            pct = round((c - p) / p * 100, 1)
        deltas[code] = {
            "current": c,
            "previous": p,
            "delta_abs": c - p,
            "delta_pct": pct,
        }

    return {
        "year": year, "month": month,
        "prev_year": prev_year, "prev_month": prev_month,
        "current_total": sum(cur.values()),
        "previous_total": sum(prev.values()),
        "features": deltas,
    }


# ─────────────────────────────────────────────────────────────────────
# SCHEDULED EVENTS — forward-looking calendar layer
#
# Backs the Schedule / Agenda / iCal slice of the CalendarPage. The
# existing /calendar/* endpoints above answer "what HAPPENED" by
# aggregating SystemActivityLog. The endpoints below answer "what's
# COMING UP" by reading + writing a dedicated calendar_events table.
#
# Endpoints:
#   POST   /calendar/scheduled         — create an event
#   GET    /calendar/scheduled         — list events in a window
#   GET    /calendar/scheduled/{id}    — fetch single
#   PATCH  /calendar/scheduled/{id}    — update fields
#   DELETE /calendar/scheduled/{id}    — delete
#   POST   /calendar/scheduled/{id}/complete — mark completed (preserves audit trail)
#   GET    /calendar/agenda            — Today / Tomorrow / Later this week buckets
#   GET    /calendar/upcoming          — next N days, flat list
#   GET    /calendar/auto-suggestions  — derived follow-ups (outreach state)
#   GET    /calendar/export.ics        — iCalendar (.ics) export
# ─────────────────────────────────────────────────────────────────────

import io
import re
from typing import Literal

from fastapi import HTTPException, Response
from pydantic import BaseModel, Field
from sqlalchemy import and_, asc, delete as sa_delete, update as sa_update

from src.models.calendar_event import CalendarEvent

# Colors per event_type — keeps server + client + iCal in lock-step so
# Google / Apple / Outlook see the same color the dashboard does.
EVENT_TYPE_COLOR: dict[str, str] = {
    "interview": "violet",
    "follow_up": "blue",
    "deadline": "red",
    "deep_work": "emerald",
    "intro_call": "cyan",
    "prep": "amber",
    "networking": "pink",
    "reminder": "slate",
    "custom": "indigo",
}

EVENT_TYPE_LABEL: dict[str, str] = {
    "interview": "Interview",
    "follow_up": "Follow-up",
    "deadline": "Deadline",
    "deep_work": "Deep Work",
    "intro_call": "Intro Call",
    "prep": "Prep",
    "networking": "Networking",
    "reminder": "Reminder",
    "custom": "Custom",
}

VALID_EVENT_TYPES = set(EVENT_TYPE_LABEL.keys())
VALID_STATUSES = {"scheduled", "completed", "cancelled", "no_show", "rescheduled"}
VALID_PRIORITIES = {"low", "normal", "high", "critical"}


async def _hydrate_entities(
    session: AsyncSession,
    events: list[dict],
) -> None:
    """Mutate-in-place: attach entity_type / entity_label / entity_link
    to every event in `events` whose job_id / contact_id / company_id
    resolves to a real catalog row. One batch lookup per entity kind so
    the cost stays O(1) regardless of result size."""
    job_ids = {e["job_id"] for e in events if e.get("job_id")}
    contact_ids = {e["contact_id"] for e in events if e.get("contact_id")}
    company_ids = {e["company_id"] for e in events if e.get("company_id")}
    job_map: dict[str, str] = {}
    contact_map: dict[str, str] = {}
    company_map: dict[str, str] = {}

    if job_ids:
        stmt = sa.text(
            "SELECT j.id::text AS id, j.title, c.name AS company "
            "FROM jobs j LEFT JOIN companies c ON c.id = j.company_id "
            "WHERE j.id IN :ids"
        ).bindparams(sa.bindparam("ids", expanding=True))
        rows = (await session.execute(stmt, {"ids": list(job_ids)})).mappings().all()
        for r in rows:
            job_map[r["id"]] = (
                f"{r['title']} · {r['company']}" if r["company"] else r["title"]
            )
    if contact_ids:
        stmt = sa.text(
            "SELECT id::text AS id, name, title FROM contacts WHERE id IN :ids"
        ).bindparams(sa.bindparam("ids", expanding=True))
        rows = (await session.execute(stmt, {"ids": list(contact_ids)})).mappings().all()
        for r in rows:
            contact_map[r["id"]] = (
                f"{r['name']} · {r['title']}" if r["title"] else r["name"]
            )
    if company_ids:
        stmt = sa.text(
            "SELECT id::text AS id, name FROM companies WHERE id IN :ids"
        ).bindparams(sa.bindparam("ids", expanding=True))
        rows = (await session.execute(stmt, {"ids": list(company_ids)})).mappings().all()
        for r in rows:
            company_map[r["id"]] = r["name"]

    for e in events:
        # Priority order: job → contact → company (most specific first).
        if e.get("job_id") and job_map.get(e["job_id"]):
            e["entity_type"] = "job"
            e["entity_label"] = job_map[e["job_id"]]
            e["entity_link"] = f"/jobs/{e['job_id']}"
        elif e.get("contact_id") and contact_map.get(e["contact_id"]):
            e["entity_type"] = "contact"
            e["entity_label"] = contact_map[e["contact_id"]]
            e["entity_link"] = f"/contacts?id={e['contact_id']}"
        elif e.get("company_id") and company_map.get(e["company_id"]):
            e["entity_type"] = "company"
            e["entity_label"] = company_map[e["company_id"]]
            e["entity_link"] = f"/companies/{e['company_id']}"
        else:
            e["entity_type"] = None
            e["entity_label"] = None
            e["entity_link"] = None


def _event_to_dict(e: CalendarEvent) -> dict:
    """Stable serialization — every field the frontend cares about."""
    return {
        "id": str(e.id),
        "event_type": e.event_type,
        "event_type_label": EVENT_TYPE_LABEL.get(e.event_type, e.event_type),
        "title": e.title,
        "description": e.description,
        "start_at": e.start_at.isoformat(),
        "end_at": e.end_at.isoformat() if e.end_at else None,
        "all_day": e.all_day,
        "timezone": e.timezone,
        "location": e.location,
        "video_link": e.video_link,
        "status": e.status,
        "priority": e.priority,
        "color": e.color or EVENT_TYPE_COLOR.get(e.event_type, "slate"),
        "job_id": str(e.job_id) if e.job_id else None,
        "contact_id": str(e.contact_id) if e.contact_id else None,
        "application_id": str(e.application_id) if e.application_id else None,
        "company_id": str(e.company_id) if e.company_id else None,
        "reminder_minutes": e.reminder_minutes,
        "recurrence_rule": e.recurrence_rule,
        "source": e.source,
        "meta": e.meta or {},
        "completed_at": e.completed_at.isoformat() if e.completed_at else None,
        "created_at": e.created_at.isoformat(),
        "updated_at": e.updated_at.isoformat(),
    }


class CalendarEventCreate(BaseModel):
    event_type: str = Field(..., description="One of: interview/follow_up/deadline/deep_work/intro_call/prep/networking/reminder/custom")
    title: str = Field(..., min_length=1, max_length=300)
    description: str | None = None
    start_at: datetime
    end_at: datetime | None = None
    all_day: bool = False
    timezone: str = "UTC"
    location: str | None = None
    video_link: str | None = None
    priority: Literal["low", "normal", "high", "critical"] = "normal"
    color: str | None = None
    job_id: uuid_mod.UUID | None = None
    contact_id: uuid_mod.UUID | None = None
    application_id: uuid_mod.UUID | None = None
    company_id: uuid_mod.UUID | None = None
    reminder_minutes: int | None = Field(None, ge=0, le=43_200)
    recurrence_rule: str | None = None
    source: Literal["manual", "suggestion", "auto", "imported"] = "manual"
    meta: dict = Field(default_factory=dict)


class CalendarEventUpdate(BaseModel):
    event_type: str | None = None
    title: str | None = Field(None, min_length=1, max_length=300)
    description: str | None = None
    start_at: datetime | None = None
    end_at: datetime | None = None
    all_day: bool | None = None
    timezone: str | None = None
    location: str | None = None
    video_link: str | None = None
    status: str | None = None
    priority: str | None = None
    color: str | None = None
    job_id: uuid_mod.UUID | None = None
    contact_id: uuid_mod.UUID | None = None
    application_id: uuid_mod.UUID | None = None
    company_id: uuid_mod.UUID | None = None
    reminder_minutes: int | None = Field(None, ge=0, le=43_200)
    recurrence_rule: str | None = None
    meta: dict | None = None


def _validate_event_payload(event_type: str | None = None, status: str | None = None, priority: str | None = None) -> None:
    if event_type is not None and event_type not in VALID_EVENT_TYPES:
        raise HTTPException(
            status_code=422,
            detail=f"event_type must be one of {sorted(VALID_EVENT_TYPES)}",
        )
    if status is not None and status not in VALID_STATUSES:
        raise HTTPException(
            status_code=422,
            detail=f"status must be one of {sorted(VALID_STATUSES)}",
        )
    if priority is not None and priority not in VALID_PRIORITIES:
        raise HTTPException(
            status_code=422,
            detail=f"priority must be one of {sorted(VALID_PRIORITIES)}",
        )


@router.post("/scheduled", status_code=201)
async def create_scheduled_event(
    payload: CalendarEventCreate,
    user_id: uuid_mod.UUID = Depends(get_current_user_id),
    session: AsyncSession = Depends(get_db),
):
    """Create a new scheduled calendar event."""
    _validate_event_payload(payload.event_type, None, payload.priority)
    if payload.end_at and payload.end_at < payload.start_at:
        raise HTTPException(status_code=422, detail="end_at must be >= start_at")

    ev = CalendarEvent(
        user_id=user_id,
        event_type=payload.event_type,
        title=payload.title,
        description=payload.description,
        start_at=payload.start_at,
        end_at=payload.end_at,
        all_day=payload.all_day,
        timezone=payload.timezone,
        location=payload.location,
        video_link=payload.video_link,
        priority=payload.priority,
        color=payload.color or EVENT_TYPE_COLOR.get(payload.event_type),
        job_id=payload.job_id,
        contact_id=payload.contact_id,
        application_id=payload.application_id,
        company_id=payload.company_id,
        reminder_minutes=payload.reminder_minutes,
        recurrence_rule=payload.recurrence_rule,
        source=payload.source,
        meta=payload.meta,
    )
    session.add(ev)
    await session.commit()
    await session.refresh(ev)
    out = _event_to_dict(ev)
    await _hydrate_entities(session, [out])
    return out


@router.get("/scheduled")
async def list_scheduled_events(
    start: str | None = Query(None, description="ISO datetime; default now()"),
    end: str | None = Query(None, description="ISO datetime; default start + 30d"),
    event_type: str | None = Query(None),
    status: str | None = Query(None, description="CSV of statuses; default all non-cancelled"),
    job_id: uuid_mod.UUID | None = None,
    contact_id: uuid_mod.UUID | None = None,
    company_id: uuid_mod.UUID | None = None,
    application_id: uuid_mod.UUID | None = None,
    limit: int = Query(500, ge=1, le=2000),
    user_id: uuid_mod.UUID = Depends(get_current_user_id),
    session: AsyncSession = Depends(get_db),
):
    """List scheduled events in a time window with optional filters.

    Window is INCLUSIVE on both ends to match how the schedule grid
    queries each visible day. Default window is now → +30 days.
    """
    if start:
        start_dt = datetime.fromisoformat(start.replace("Z", "+00:00"))
    else:
        start_dt = datetime.now(tz=timezone.utc)
    if end:
        end_dt = datetime.fromisoformat(end.replace("Z", "+00:00"))
    else:
        end_dt = start_dt + timedelta(days=30)
    if start_dt.tzinfo is None:
        start_dt = start_dt.replace(tzinfo=timezone.utc)
    if end_dt.tzinfo is None:
        end_dt = end_dt.replace(tzinfo=timezone.utc)

    conds = [
        CalendarEvent.user_id == user_id,
        CalendarEvent.start_at >= start_dt,
        CalendarEvent.start_at < end_dt,
    ]
    if event_type:
        types = [t.strip() for t in event_type.split(",") if t.strip()]
        if types:
            conds.append(CalendarEvent.event_type.in_(types))
    if status:
        statuses = [s.strip() for s in status.split(",") if s.strip()]
        if statuses:
            conds.append(CalendarEvent.status.in_(statuses))
    else:
        # Default: hide cancelled to keep the calendar clean. The caller
        # can still pass status=cancelled explicitly when needed.
        conds.append(CalendarEvent.status != "cancelled")

    if job_id:
        conds.append(CalendarEvent.job_id == job_id)
    if contact_id:
        conds.append(CalendarEvent.contact_id == contact_id)
    if company_id:
        conds.append(CalendarEvent.company_id == company_id)
    if application_id:
        conds.append(CalendarEvent.application_id == application_id)

    rows = (await session.execute(
        select(CalendarEvent).where(and_(*conds)).order_by(asc(CalendarEvent.start_at)).limit(limit)
    )).scalars().all()

    events_dicts = [_event_to_dict(e) for e in rows]
    await _hydrate_entities(session, events_dicts)

    # Build by_date bucket map keyed by LOCAL date (UTC for now, see
    # note in agenda for tz-aware grouping). The bucket re-uses the
    # already-hydrated dicts so chips show entity labels too.
    buckets: dict[str, list[dict]] = defaultdict(list)
    by_type_count: dict[str, int] = defaultdict(int)
    by_id = {d["id"]: d for d in events_dicts}
    for ev in rows:
        d = ev.start_at.astimezone(timezone.utc).date().isoformat()
        buckets[d].append(by_id[str(ev.id)])
        by_type_count[ev.event_type] += 1

    return {
        "events": events_dicts,
        "by_date": dict(buckets),
        "by_type": dict(by_type_count),
        "window_start": start_dt.isoformat(),
        "window_end": end_dt.isoformat(),
        "total": len(rows),
    }


@router.get("/scheduled/{event_id}")
async def get_scheduled_event(
    event_id: uuid_mod.UUID,
    user_id: uuid_mod.UUID = Depends(get_current_user_id),
    session: AsyncSession = Depends(get_db),
):
    ev = (await session.execute(
        select(CalendarEvent).where(
            CalendarEvent.id == event_id, CalendarEvent.user_id == user_id
        )
    )).scalar_one_or_none()
    if not ev:
        raise HTTPException(status_code=404, detail="Event not found")
    out = _event_to_dict(ev)
    await _hydrate_entities(session, [out])
    return out


@router.patch("/scheduled/{event_id}")
async def update_scheduled_event(
    event_id: uuid_mod.UUID,
    payload: CalendarEventUpdate,
    user_id: uuid_mod.UUID = Depends(get_current_user_id),
    session: AsyncSession = Depends(get_db),
):
    _validate_event_payload(payload.event_type, payload.status, payload.priority)
    ev = (await session.execute(
        select(CalendarEvent).where(
            CalendarEvent.id == event_id, CalendarEvent.user_id == user_id
        )
    )).scalar_one_or_none()
    if not ev:
        raise HTTPException(status_code=404, detail="Event not found")

    data = payload.model_dump(exclude_unset=True)
    if "end_at" in data and data["end_at"] and "start_at" in data and data["start_at"]:
        if data["end_at"] < data["start_at"]:
            raise HTTPException(status_code=422, detail="end_at must be >= start_at")
    elif "end_at" in data and data["end_at"] and ev.start_at and data["end_at"] < ev.start_at:
        raise HTTPException(status_code=422, detail="end_at must be >= start_at")

    for k, v in data.items():
        setattr(ev, k, v)

    # Auto-fill completed_at when status flips to completed
    if data.get("status") == "completed" and ev.completed_at is None:
        ev.completed_at = datetime.now(tz=timezone.utc)

    await session.commit()
    await session.refresh(ev)
    out = _event_to_dict(ev)
    await _hydrate_entities(session, [out])
    return out


@router.delete("/scheduled/{event_id}", status_code=204)
async def delete_scheduled_event(
    event_id: uuid_mod.UUID,
    user_id: uuid_mod.UUID = Depends(get_current_user_id),
    session: AsyncSession = Depends(get_db),
):
    res = await session.execute(
        sa_delete(CalendarEvent).where(
            CalendarEvent.id == event_id, CalendarEvent.user_id == user_id
        )
    )
    await session.commit()
    if res.rowcount == 0:
        raise HTTPException(status_code=404, detail="Event not found")
    return Response(status_code=204)


@router.post("/scheduled/{event_id}/complete")
async def complete_scheduled_event(
    event_id: uuid_mod.UUID,
    user_id: uuid_mod.UUID = Depends(get_current_user_id),
    session: AsyncSession = Depends(get_db),
):
    """Shortcut: mark an event completed without sending the full PATCH."""
    res = await session.execute(
        sa_update(CalendarEvent)
        .where(CalendarEvent.id == event_id, CalendarEvent.user_id == user_id)
        .values(status="completed", completed_at=datetime.now(tz=timezone.utc))
        .returning(CalendarEvent.id)
    )
    if res.scalar_one_or_none() is None:
        raise HTTPException(status_code=404, detail="Event not found")
    await session.commit()
    return {"ok": True, "id": str(event_id)}


@router.get("/agenda")
async def get_agenda(
    user_id: uuid_mod.UUID = Depends(get_current_user_id),
    session: AsyncSession = Depends(get_db),
):
    """Today / Tomorrow / Later-this-week / Next-week buckets.

    Drives the "what's on deck" widget at the top of the Schedule view.
    Events are placed in the FIRST bucket they qualify for so each event
    appears in exactly one list (no double-counting).
    """
    now = datetime.now(tz=timezone.utc)
    today_end = (now.replace(hour=0, minute=0, second=0, microsecond=0) + timedelta(days=1))
    tomorrow_end = today_end + timedelta(days=1)
    week_end = today_end + timedelta(days=7)
    next_week_end = today_end + timedelta(days=14)

    rows = (await session.execute(
        select(CalendarEvent).where(
            CalendarEvent.user_id == user_id,
            CalendarEvent.start_at >= now.replace(hour=0, minute=0, second=0, microsecond=0),
            CalendarEvent.start_at < next_week_end,
            CalendarEvent.status.in_(["scheduled", "rescheduled"]),
        ).order_by(asc(CalendarEvent.start_at))
    )).scalars().all()

    # Hydrate ALL events first so each bucket carries entity labels.
    all_dicts = [_event_to_dict(ev) for ev in rows]
    await _hydrate_entities(session, all_dicts)
    by_id = {d["id"]: d for d in all_dicts}

    today: list[dict] = []
    tomorrow: list[dict] = []
    this_week: list[dict] = []
    next_week: list[dict] = []
    overdue: list[dict] = []

    for ev in rows:
        d = by_id[str(ev.id)]
        s = ev.start_at
        if s < now and (ev.end_at is None or ev.end_at < now):
            overdue.append(d)
        elif s < today_end:
            today.append(d)
        elif s < tomorrow_end:
            tomorrow.append(d)
        elif s < week_end:
            this_week.append(d)
        else:
            next_week.append(d)

    active_now = [
        by_id[str(ev.id)]
        for ev in rows
        if ev.start_at <= now and (ev.end_at is None or ev.end_at >= now)
    ]

    return {
        "now": now.isoformat(),
        "active_now": active_now,
        "overdue": overdue,
        "today": today,
        "tomorrow": tomorrow,
        "this_week": this_week,
        "next_week": next_week,
        "counts": {
            "active_now": len(active_now),
            "overdue": len(overdue),
            "today": len(today),
            "tomorrow": len(tomorrow),
            "this_week": len(this_week),
            "next_week": len(next_week),
            "total": len(rows) + len(overdue),
        },
    }


@router.get("/upcoming")
async def get_upcoming(
    days: int = Query(7, ge=1, le=90),
    user_id: uuid_mod.UUID = Depends(get_current_user_id),
    session: AsyncSession = Depends(get_db),
):
    """Flat list of upcoming events in the next N days, plus type rollup."""
    now = datetime.now(tz=timezone.utc)
    horizon = now + timedelta(days=days)
    rows = (await session.execute(
        select(CalendarEvent).where(
            CalendarEvent.user_id == user_id,
            CalendarEvent.start_at >= now.replace(hour=0, minute=0, second=0, microsecond=0),
            CalendarEvent.start_at < horizon,
            CalendarEvent.status.in_(["scheduled", "rescheduled"]),
        ).order_by(asc(CalendarEvent.start_at))
    )).scalars().all()

    by_type: dict[str, int] = defaultdict(int)
    by_priority: dict[str, int] = defaultdict(int)
    for ev in rows:
        by_type[ev.event_type] += 1
        by_priority[ev.priority] += 1

    events_dicts = [_event_to_dict(e) for e in rows]
    await _hydrate_entities(session, events_dicts)
    return {
        "events": events_dicts,
        "by_type": dict(by_type),
        "by_priority": dict(by_priority),
        "horizon_days": days,
        "horizon_at": horizon.isoformat(),
        "total": len(rows),
    }


@router.get("/auto-suggestions")
async def get_auto_suggestions(
    user_id: uuid_mod.UUID = Depends(get_current_user_id),
    session: AsyncSession = Depends(get_db),
):
    """Heuristic follow-up suggestions derived from current outreach + applicator state.

    Three heuristics today (more can be layered without changing the
    contract):

      1. Outreach with no reply for ≥ 5 business days       → follow_up
      2. Applications submitted ≥ 7 days ago, status open   → follow_up
      3. Interviews missing prep blocks (interview without
         a paired 'prep' event in the prior 24h)            → prep
    """
    now = datetime.now(tz=timezone.utc)
    suggestions: list[dict] = []

    # --- Heuristic 1: outreach with no reply (5d quiet) -------------
    # outreach_messages doesn't have a reply_at column — replies are
    # tracked via the message status field (`replied`) and inbound
    # threads in outreach_events. Filter for messages whose status is
    # NOT in the replied/responded set and that are >= 5 days old.
    try:
        msg_rows = (await session.execute(sa.text("""
            SELECT m.id, m.contact_id, m.sent_at, c.name AS contact_name, c.title AS contact_title
            FROM outreach_messages m
            LEFT JOIN contacts c ON c.id = m.contact_id
            WHERE m.user_id = :uid
              AND m.sent_at IS NOT NULL
              AND m.sent_at < now() - interval '5 days'
              AND COALESCE(m.status, '') NOT IN ('replied', 'responded', 'bounced')
              AND NOT EXISTS (
                  SELECT 1 FROM calendar_events e
                  WHERE e.user_id = m.user_id
                    AND e.contact_id = m.contact_id
                    AND e.event_type = 'follow_up'
                    AND e.start_at >= now()
              )
            ORDER BY m.sent_at ASC LIMIT 25
        """), {"uid": user_id})).mappings().all()
        for r in msg_rows:
            suggestions.append({
                "kind": "follow_up",
                "title": f"Follow up with {r['contact_name'] or 'contact'}",
                "rationale": f"No reply in {(now - r['sent_at']).days}d since first outreach",
                "suggested_start": (now + timedelta(days=1)).replace(hour=10, minute=0, second=0, microsecond=0).isoformat(),
                "contact_id": str(r["contact_id"]) if r["contact_id"] else None,
                "event_type": "follow_up",
                "priority": "normal",
                "meta": {
                    "trigger": "quiet_outreach",
                    "contact_title": r["contact_title"],
                    "outreach_message_id": str(r["id"]),
                },
            })
    except Exception as exc:  # noqa: BLE001
        await session.rollback()
        log.warning("auto_suggestions_outreach_query_failed", error=str(exc))

    # --- Heuristic 2: open applications with no nudge (7d) ----------
    # applications.completed_at is when the submission landed. response_date
    # being NULL means no recruiter signal yet. jobs.company_name carries
    # the readable company string (no `company` col).
    try:
        app_rows = (await session.execute(sa.text("""
            SELECT a.id, a.job_id, a.completed_at, j.title AS job_title, c.name AS job_company
            FROM applications a
            LEFT JOIN jobs j ON j.id = a.job_id
            LEFT JOIN companies c ON c.id = j.company_id
            WHERE a.user_id = :uid
              AND a.status IN ('success', 'submitted', 'pending')
              AND a.completed_at IS NOT NULL
              AND a.completed_at < now() - interval '7 days'
              AND a.response_date IS NULL
              AND NOT EXISTS (
                  SELECT 1 FROM calendar_events e
                  WHERE e.user_id = a.user_id
                    AND e.application_id = a.id
                    AND e.event_type IN ('follow_up','reminder')
                    AND e.start_at >= now()
              )
            ORDER BY a.completed_at ASC LIMIT 25
        """), {"uid": user_id})).mappings().all()
        for r in app_rows:
            suggestions.append({
                "kind": "follow_up",
                "title": f"Nudge on {r['job_title'] or 'application'}",
                "rationale": f"Applied {(now - r['completed_at']).days}d ago — no recruiter response yet",
                "suggested_start": (now + timedelta(days=1)).replace(hour=14, minute=0, second=0, microsecond=0).isoformat(),
                "application_id": str(r["id"]),
                "job_id": str(r["job_id"]) if r["job_id"] else None,
                "event_type": "follow_up",
                "priority": "normal",
                "meta": {
                    "trigger": "stale_application",
                    "company": r["job_company"],
                },
            })
    except Exception as exc:  # noqa: BLE001
        await session.rollback()
        log.warning("auto_suggestions_application_query_failed", error=str(exc))

    # --- Heuristic 3: interviews missing prep block ----------------
    try:
        iv_rows = (await session.execute(sa.text("""
            SELECT i.id, i.title, i.start_at, i.job_id
            FROM calendar_events i
            WHERE i.user_id = :uid
              AND i.event_type = 'interview'
              AND i.status IN ('scheduled', 'rescheduled')
              AND i.start_at > now()
              AND i.start_at < now() + interval '14 days'
              AND NOT EXISTS (
                  SELECT 1 FROM calendar_events p
                  WHERE p.user_id = i.user_id
                    AND p.event_type = 'prep'
                    AND p.start_at >= i.start_at - interval '24 hours'
                    AND p.start_at <= i.start_at
              )
            ORDER BY i.start_at ASC LIMIT 10
        """), {"uid": user_id})).mappings().all()
        for r in iv_rows:
            iv_start: datetime = r["start_at"]
            prep_start = iv_start - timedelta(hours=2)
            suggestions.append({
                "kind": "prep",
                "title": f"Prep for {r['title']}",
                "rationale": "Interview scheduled with no prep block in the prior 24h",
                "suggested_start": prep_start.isoformat(),
                "suggested_end": iv_start.isoformat(),
                "event_type": "prep",
                "priority": "high",
                "job_id": str(r["job_id"]) if r["job_id"] else None,
                "meta": {
                    "trigger": "missing_prep",
                    "interview_event_id": str(r["id"]),
                },
            })
    except Exception as exc:  # noqa: BLE001
        await session.rollback()
        log.warning("auto_suggestions_interview_query_failed", error=str(exc))

    # --- Heuristic 4: high-fit jobs never applied ------------------
    # The catalog typically holds thousands of scored jobs; the user
    # only acts on the very top. Surface the top 10 by score that have
    # no application AND no scheduled deep-work / application event so
    # the user can carve a real apply block onto the calendar.
    try:
        # jobs is a global catalog (no user_id) — scope via the user's
        # applications + scheduled events for the "not-yet-acted-on"
        # filter. Status='scored' keeps expired/closed jobs out.
        job_rows = (await session.execute(sa.text("""
            SELECT j.id, j.title, j.relevance_score, j.location,
                   c.name AS company_name, c.id AS company_id
            FROM jobs j
            LEFT JOIN companies c ON c.id = j.company_id
            WHERE j.relevance_score >= 0.75
              AND COALESCE(j.status, '') NOT IN ('expired', 'closed', 'archived')
              AND NOT EXISTS (
                  SELECT 1 FROM applications a WHERE a.job_id = j.id AND a.user_id = :uid
              )
              AND NOT EXISTS (
                  SELECT 1 FROM calendar_events e
                  WHERE e.user_id = :uid
                    AND e.job_id = j.id
                    AND e.start_at >= now()
              )
            ORDER BY j.relevance_score DESC
            LIMIT 10
        """), {"uid": user_id})).mappings().all()
        # Stagger suggested slots through tomorrow + day-after at 30-min
        # intervals starting 9 AM so they don't all collide.
        base = (now + timedelta(days=1)).replace(hour=9, minute=0, second=0, microsecond=0)
        for idx, r in enumerate(job_rows):
            slot = base + timedelta(minutes=30 * idx)
            score_pct = round(float(r["relevance_score"]) * 100)
            suggestions.append({
                "kind": "apply",
                "title": f"Apply to {r['title']}",
                "rationale": f"Score {score_pct}% · {r['company_name'] or 'company'} · top match in your catalog with no application yet",
                "suggested_start": slot.isoformat(),
                "suggested_end": (slot + timedelta(minutes=30)).isoformat(),
                "event_type": "deep_work",
                "priority": "high" if score_pct >= 90 else "normal",
                "job_id": str(r["id"]),
                "company_id": str(r["company_id"]) if r["company_id"] else None,
                "meta": {
                    "trigger": "high_fit_unapplied",
                    "company": r["company_name"],
                    "score_pct": score_pct,
                    "location": r["location"],
                },
            })
    except Exception as exc:  # noqa: BLE001
        await session.rollback()
        log.warning("auto_suggestions_jobs_query_failed", error=str(exc))

    # --- Heuristic 5: high-fit contacts with email + no outreach ----
    # The "warm cold" cohort — they're already mutuals or have a clear
    # path, just hadn't been messaged. Suggest a 30-min outreach block.
    try:
        contact_rows = (await session.execute(sa.text("""
            SELECT ct.id, ct.name, ct.title, ct.relevance_score, ct.email,
                   ct.company_id, co.name AS company_name
            FROM contacts ct
            LEFT JOIN companies co ON co.id = ct.company_id
            WHERE ct.user_id = :uid
              AND ct.relevance_score >= 0.7
              AND ct.email IS NOT NULL
              AND NOT EXISTS (
                  SELECT 1 FROM outreach_messages m
                  WHERE m.contact_id = ct.id AND m.user_id = :uid
              )
              AND NOT EXISTS (
                  SELECT 1 FROM calendar_events e
                  WHERE e.user_id = ct.user_id
                    AND e.contact_id = ct.id
                    AND e.start_at >= now()
              )
            ORDER BY ct.relevance_score DESC
            LIMIT 10
        """), {"uid": user_id})).mappings().all()
        base = (now + timedelta(days=1)).replace(hour=11, minute=0, second=0, microsecond=0)
        for idx, r in enumerate(contact_rows):
            slot = base + timedelta(minutes=20 * idx)
            score_pct = round(float(r["relevance_score"]) * 100)
            suggestions.append({
                "kind": "outreach",
                "title": f"Reach out to {r['name']}",
                "rationale": f"Fit {score_pct}% · {r['title'] or r['company_name'] or 'high-fit contact'} · email on file, never messaged",
                "suggested_start": slot.isoformat(),
                "suggested_end": (slot + timedelta(minutes=20)).isoformat(),
                "event_type": "networking",
                "priority": "normal",
                "contact_id": str(r["id"]),
                "company_id": str(r["company_id"]) if r["company_id"] else None,
                "meta": {
                    "trigger": "warm_cold_contact",
                    "company": r["company_name"],
                    "score_pct": score_pct,
                    "title": r["title"],
                },
            })
    except Exception as exc:  # noqa: BLE001
        await session.rollback()
        log.warning("auto_suggestions_contacts_query_failed", error=str(exc))

    # --- Heuristic 6: post-interview debrief blocks ----------------
    # Every upcoming interview gets a paired 15-min debrief immediately
    # after, where the user can capture impressions while fresh. Skip
    # if a debrief already exists.
    try:
        debrief_rows = (await session.execute(sa.text("""
            SELECT i.id, i.title, i.start_at, i.end_at, i.job_id, i.contact_id, i.company_id
            FROM calendar_events i
            WHERE i.user_id = :uid
              AND i.event_type = 'interview'
              AND i.status IN ('scheduled', 'rescheduled')
              AND i.start_at > now()
              AND i.start_at < now() + interval '14 days'
              AND NOT EXISTS (
                  SELECT 1 FROM calendar_events d
                  WHERE d.user_id = i.user_id
                    AND d.event_type = 'reminder'
                    AND COALESCE(d.meta->>'kind', '') = 'debrief'
                    AND d.start_at >= COALESCE(i.end_at, i.start_at + interval '1 hour')
                    AND d.start_at <= COALESCE(i.end_at, i.start_at + interval '1 hour') + interval '2 hours'
              )
            ORDER BY i.start_at ASC LIMIT 10
        """), {"uid": user_id})).mappings().all()
        for r in debrief_rows:
            iv_end = r["end_at"] or (r["start_at"] + timedelta(hours=1))
            suggestions.append({
                "kind": "debrief",
                "title": f"Debrief: {r['title']}",
                "rationale": "Capture impressions while fresh — 15 min right after the interview",
                "suggested_start": iv_end.isoformat(),
                "suggested_end": (iv_end + timedelta(minutes=15)).isoformat(),
                "event_type": "reminder",
                "priority": "normal",
                "job_id": str(r["job_id"]) if r["job_id"] else None,
                "contact_id": str(r["contact_id"]) if r["contact_id"] else None,
                "company_id": str(r["company_id"]) if r["company_id"] else None,
                "meta": {
                    "trigger": "interview_debrief",
                    "kind": "debrief",
                    "interview_event_id": str(r["id"]),
                },
            })
    except Exception as exc:  # noqa: BLE001
        await session.rollback()
        log.warning("auto_suggestions_debrief_query_failed", error=str(exc))

    # ── Hydrate entity labels ─────────────────────────────────────
    # Each suggestion already has the entity FKs set; we look them up
    # in batch and attach `entity_label` + `entity_type` so the
    # frontend renders the chip without separate fetches.
    job_ids = {s["job_id"] for s in suggestions if s.get("job_id")}
    contact_ids = {s["contact_id"] for s in suggestions if s.get("contact_id")}
    company_ids = {s["company_id"] for s in suggestions if s.get("company_id")}
    job_labels: dict[str, str] = {}
    contact_labels: dict[str, str] = {}
    company_labels: dict[str, str] = {}
    if job_ids:
        try:
            stmt = sa.text(
                "SELECT j.id::text AS id, j.title, c.name AS company "
                "FROM jobs j LEFT JOIN companies c ON c.id = j.company_id "
                "WHERE j.id IN :ids"
            ).bindparams(sa.bindparam("ids", expanding=True))
            rows = (await session.execute(stmt, {"ids": list(job_ids)})).mappings().all()
            for r in rows:
                job_labels[r["id"]] = (
                    f"{r['title']} · {r['company']}" if r["company"] else r["title"]
                )
        except Exception as exc:  # noqa: BLE001
            await session.rollback()
            log.warning("auto_suggestions_job_label_failed", error=str(exc))
    if contact_ids:
        try:
            stmt = sa.text(
                "SELECT id::text AS id, name, title FROM contacts WHERE id IN :ids"
            ).bindparams(sa.bindparam("ids", expanding=True))
            rows = (await session.execute(stmt, {"ids": list(contact_ids)})).mappings().all()
            for r in rows:
                contact_labels[r["id"]] = (
                    f"{r['name']} · {r['title']}" if r["title"] else r["name"]
                )
        except Exception as exc:  # noqa: BLE001
            await session.rollback()
            log.warning("auto_suggestions_contact_label_failed", error=str(exc))
    if company_ids:
        try:
            stmt = sa.text(
                "SELECT id::text AS id, name FROM companies WHERE id IN :ids"
            ).bindparams(sa.bindparam("ids", expanding=True))
            rows = (await session.execute(stmt, {"ids": list(company_ids)})).mappings().all()
            for r in rows:
                company_labels[r["id"]] = r["name"]
        except Exception as exc:  # noqa: BLE001
            await session.rollback()
            log.warning("auto_suggestions_company_label_failed", error=str(exc))
    for s in suggestions:
        if s.get("job_id") and job_labels.get(s["job_id"]):
            s["entity_type"] = "job"
            s["entity_label"] = job_labels[s["job_id"]]
            s["entity_link"] = f"/jobs/{s['job_id']}"
        elif s.get("contact_id") and contact_labels.get(s["contact_id"]):
            s["entity_type"] = "contact"
            s["entity_label"] = contact_labels[s["contact_id"]]
            s["entity_link"] = f"/contacts?id={s['contact_id']}"
        elif s.get("company_id") and company_labels.get(s["company_id"]):
            s["entity_type"] = "company"
            s["entity_label"] = company_labels[s["company_id"]]
            s["entity_link"] = f"/companies/{s['company_id']}"

    # Stable sort: priority (critical → high → normal → low), then by
    # suggested_start ascending so soonest urgent items lead.
    prio_rank = {"critical": 0, "high": 1, "normal": 2, "low": 3}
    suggestions.sort(
        key=lambda s: (prio_rank.get(s.get("priority", "normal"), 2), s.get("suggested_start", ""))
    )

    return {
        "suggestions": suggestions,
        "count": len(suggestions),
        "by_kind": {
            k: sum(1 for s in suggestions if s.get("kind") == k)
            for k in {s.get("kind") for s in suggestions}
        },
        "generated_at": now.isoformat(),
    }


# ── Entity link-search ──────────────────────────────────────────────
# Powers the "Linked to" combobox on EventComposer. Searches across
# jobs / contacts / companies the user owns; returns the top 10 hits
# with a stable shape: { id, type, label, sub, deep_link }.

@router.get("/link-search")
async def link_search(
    type: Literal["job", "contact", "company"] = Query(..., description="Entity kind"),
    q: str = Query("", description="Free-text query"),
    limit: int = Query(10, ge=1, le=50),
    user_id: uuid_mod.UUID = Depends(get_current_user_id),
    session: AsyncSession = Depends(get_db),
):
    """Search for entities the user can link to a calendar event."""
    qstr = (q or "").strip().lower()
    pattern = f"%{qstr}%" if qstr else "%"

    # jobs + companies are global catalog tables — no user_id column.
    # Returning the global catalog is the right behavior for a linker
    # (the user picks any job/company to associate with their event).
    if type == "job":
        rows = (await session.execute(sa.text("""
            SELECT j.id::text AS id, j.title, j.location,
                   j.relevance_score, c.name AS company_name
            FROM jobs j LEFT JOIN companies c ON c.id = j.company_id
            WHERE COALESCE(j.status, '') NOT IN ('expired', 'closed', 'archived')
              AND (LOWER(j.title) LIKE :pat OR LOWER(COALESCE(c.name,'')) LIKE :pat)
            ORDER BY j.relevance_score DESC NULLS LAST, j.created_at DESC
            LIMIT :lim
        """), {"pat": pattern, "lim": limit})).mappings().all()
        return {
            "results": [
                {
                    "id": r["id"],
                    "type": "job",
                    "label": r["title"],
                    "sub": " · ".join(p for p in [r["company_name"], r["location"]] if p),
                    "score": float(r["relevance_score"]) if r["relevance_score"] is not None else None,
                    "deep_link": f"/jobs/{r['id']}",
                }
                for r in rows
            ],
        }

    if type == "contact":
        rows = (await session.execute(sa.text("""
            SELECT ct.id::text AS id, ct.name, ct.title, ct.email,
                   ct.relevance_score, co.name AS company_name
            FROM contacts ct LEFT JOIN companies co ON co.id = ct.company_id
            WHERE ct.user_id = :uid
              AND (LOWER(ct.name) LIKE :pat
                   OR LOWER(COALESCE(ct.title,'')) LIKE :pat
                   OR LOWER(COALESCE(co.name,'')) LIKE :pat)
            ORDER BY ct.relevance_score DESC NULLS LAST, ct.created_at DESC
            LIMIT :lim
        """), {"uid": user_id, "pat": pattern, "lim": limit})).mappings().all()
        return {
            "results": [
                {
                    "id": r["id"],
                    "type": "contact",
                    "label": r["name"],
                    "sub": " · ".join(p for p in [r["title"], r["company_name"]] if p),
                    "email": r["email"],
                    "score": float(r["relevance_score"]) if r["relevance_score"] is not None else None,
                    "deep_link": f"/contacts?id={r['id']}",
                }
                for r in rows
            ],
        }

    # company (global catalog — no user_id)
    rows = (await session.execute(sa.text("""
        SELECT id::text AS id, name, industry, employee_count_max
        FROM companies
        WHERE LOWER(name) LIKE :pat
        ORDER BY employee_count_max DESC NULLS LAST, name ASC
        LIMIT :lim
    """), {"pat": pattern, "lim": limit})).mappings().all()
    return {
        "results": [
            {
                "id": r["id"],
                "type": "company",
                "label": r["name"],
                "sub": " · ".join(
                    p for p in [r["industry"], f"{r['employee_count_max']:,} ee" if r["employee_count_max"] else None] if p
                ),
                "deep_link": f"/companies/{r['id']}",
            }
            for r in rows
        ],
    }


def _ics_escape(text: str) -> str:
    """RFC 5545 §3.3.11 escaping."""
    return (
        text.replace("\\", "\\\\")
        .replace(",", "\\,")
        .replace(";", "\\;")
        .replace("\n", "\\n")
    )


def _ics_dt(dt: datetime, all_day: bool = False) -> str:
    if all_day:
        return dt.astimezone(timezone.utc).strftime("%Y%m%d")
    return dt.astimezone(timezone.utc).strftime("%Y%m%dT%H%M%SZ")


def _fold_line(line: str) -> str:
    """RFC 5545 §3.1 line folding — wrap at 75 octets, continuation
    lines start with a single LWSP (space). We fold on character count
    rather than octet count because all our content is ASCII or simple
    UTF-8 — close enough for downstream parsers (Google / Apple / Outlook)."""
    if len(line) <= 75:
        return line
    out = [line[:75]]
    rest = line[75:]
    while rest:
        out.append(" " + rest[:74])
        rest = rest[74:]
    return "\r\n".join(out)


@router.get("/export.ics")
async def export_ics(
    days_past: int = Query(30, ge=0, le=365),
    days_future: int = Query(180, ge=1, le=365),
    user_id: uuid_mod.UUID = Depends(get_current_user_id),
    session: AsyncSession = Depends(get_db),
):
    """Export user's scheduled events as a standards-compliant iCalendar feed.

    Importable into Google Calendar / Apple Calendar / Outlook. Default
    window: 30d back to 180d forward — covers the typical "what's on
    deck" view a recruiter / hiring-manager workflow needs.
    """
    now = datetime.now(tz=timezone.utc)
    window_start = now - timedelta(days=days_past)
    window_end = now + timedelta(days=days_future)
    rows = (await session.execute(
        select(CalendarEvent).where(
            CalendarEvent.user_id == user_id,
            CalendarEvent.start_at >= window_start,
            CalendarEvent.start_at < window_end,
            CalendarEvent.status != "cancelled",
        ).order_by(asc(CalendarEvent.start_at))
    )).scalars().all()

    lines: list[str] = [
        "BEGIN:VCALENDAR",
        "VERSION:2.0",
        "PRODID:-//JobAutoPilot//Calendar//EN",
        "CALSCALE:GREGORIAN",
        "METHOD:PUBLISH",
        f"X-WR-CALNAME:{_ics_escape('JobAutoPilot Schedule')}",
        f"X-WR-CALDESC:{_ics_escape('Interviews / follow-ups / deep work / deadlines from your job-hunt pipeline.')}",
    ]
    for ev in rows:
        # UID format must remain stable across re-exports so calendar
        # clients update an existing entry instead of duplicating it.
        uid = f"{ev.id}@jobautopilot"
        end = ev.end_at or (ev.start_at + timedelta(hours=1))
        kind = EVENT_TYPE_LABEL.get(ev.event_type, ev.event_type.title())
        summary = f"{kind} — {ev.title}"
        desc_parts: list[str] = []
        if ev.description:
            desc_parts.append(ev.description)
        if ev.video_link:
            desc_parts.append(f"Join: {ev.video_link}")
        if ev.priority and ev.priority != "normal":
            desc_parts.append(f"Priority: {ev.priority}")
        description = "\\n".join(_ics_escape(p) for p in desc_parts) if desc_parts else ""

        # priority: RFC 5545 1=highest, 5=normal, 9=lowest
        prio_map = {"critical": 1, "high": 3, "normal": 5, "low": 7}
        ev_lines = [
            "BEGIN:VEVENT",
            f"UID:{uid}",
            f"DTSTAMP:{_ics_dt(ev.updated_at)}",
            f"DTSTART{';VALUE=DATE' if ev.all_day else ''}:{_ics_dt(ev.start_at, ev.all_day)}",
            f"DTEND{';VALUE=DATE' if ev.all_day else ''}:{_ics_dt(end, ev.all_day)}",
            f"SUMMARY:{_ics_escape(summary)}",
        ]
        if description:
            ev_lines.append(f"DESCRIPTION:{description}")
        if ev.location:
            ev_lines.append(f"LOCATION:{_ics_escape(ev.location)}")
        if ev.video_link:
            ev_lines.append(f"URL:{_ics_escape(ev.video_link)}")
        ev_lines.append(f"PRIORITY:{prio_map.get(ev.priority, 5)}")
        ev_lines.append(f"STATUS:{('CONFIRMED' if ev.status in ('scheduled','completed','rescheduled') else 'CANCELLED')}")
        ev_lines.append(f"CATEGORIES:{_ics_escape(EVENT_TYPE_LABEL.get(ev.event_type, 'Custom'))}")
        if ev.reminder_minutes is not None and ev.reminder_minutes > 0:
            ev_lines.extend([
                "BEGIN:VALARM",
                "ACTION:DISPLAY",
                f"DESCRIPTION:{_ics_escape(summary)}",
                f"TRIGGER:-PT{int(ev.reminder_minutes)}M",
                "END:VALARM",
            ])
        ev_lines.append("END:VEVENT")
        lines.extend(ev_lines)

    lines.append("END:VCALENDAR")
    body = "\r\n".join(_fold_line(line) for line in lines) + "\r\n"
    return Response(
        content=body,
        media_type="text/calendar; charset=utf-8",
        headers={
            "Content-Disposition": f'attachment; filename="jobautopilot-{now:%Y%m%d}.ics"'
        },
    )


# Re-export so legacy imports of "sa" elsewhere don't trip; the file
# imports `func` and `select` already, but several inline raw SQL
# strings above use `sa.text(...)` for compatibility with the rest of
# the codebase.
import sqlalchemy as sa  # noqa: E402
