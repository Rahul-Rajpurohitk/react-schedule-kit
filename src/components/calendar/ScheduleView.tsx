/**
 * ScheduleView — Month / Week / Day calendar of user-created events.
 *
 * Three viewport modes share the same query (window-bounded
 * /calendar/scheduled fetch) but render the events differently:
 *
 *   - "month"  → 7-col grid, day cells with up to 3 chip stacks per cell
 *   - "week"   → 7-col grid with hour rail (6 AM → 10 PM) and time-positioned blocks
 *   - "day"    → single-column hour rail with full-width event blocks
 *
 * Click empty space → opens EventComposer in create mode at the clicked slot.
 * Click an event → opens EventComposer in edit mode for that event.
 */
import { useMemo, useState } from "react";
import {
  addDays, addMonths, addWeeks, eachDayOfInterval, endOfMonth, endOfWeek,
  format, isSameDay, isSameMonth, isToday, parseISO, startOfDay, startOfMonth, startOfWeek, subMonths, subWeeks,
} from "date-fns";
import { motion } from "framer-motion";
import { ChevronLeft, ChevronRight, Plus, Search, X } from "lucide-react";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { cn } from "@/lib/utils";
import {
  type CalendarEventType,
  type CalendarScheduledEvent,
  useScheduledEvents,
} from "@/api/queries/useCalendar";
import {
  EVENT_TYPES_ORDERED,
  EVENT_TYPE_DEFAULT_COLOR,
  EVENT_TYPE_ICON,
  EVENT_TYPE_LABEL,
  eventClasses,
} from "./eventStyles";
import { EventEntityBadge } from "./EventEntityBadge";

export type ScheduleMode = "month" | "week" | "day";

export interface ScheduleViewProps {
  mode: ScheduleMode;
  onModeChange: (m: ScheduleMode) => void;
  /** The anchor date — month for "month", any day in week for "week", the day for "day". */
  anchor: Date;
  onAnchorChange: (d: Date) => void;
  /** Optional event-type filter (CSV). */
  eventType?: string;
  /** Click an empty cell → callback receives an ISO start datetime suggestion. */
  onCreate: (suggestedStartIso: string) => void;
  /** Click an event → open the composer in edit mode. */
  onEdit: (event: CalendarScheduledEvent) => void;
}

const HOURS_START = 6; // visible window 6 AM
const HOURS_END = 22; // ... through 10 PM
const HOUR_HEIGHT_PX = 48; // px per hour in week/day grids

export function ScheduleView({
  mode,
  onModeChange,
  anchor,
  onAnchorChange,
  eventType,
  onCreate,
  onEdit,
}: ScheduleViewProps) {
  // Window for the API: month → padded week boundaries, week → that week,
  // day → that single day. We always end-cap with +1 day so the backend's
  // [start, end) window includes the last visible day fully.
  const { windowStart, windowEnd } = useMemo(() => {
    if (mode === "month") {
      const s = startOfWeek(startOfMonth(anchor), { weekStartsOn: 0 });
      const e = endOfWeek(endOfMonth(anchor), { weekStartsOn: 0 });
      return {
        windowStart: startOfDay(s).toISOString(),
        windowEnd: addDays(startOfDay(e), 1).toISOString(),
      };
    }
    if (mode === "week") {
      const s = startOfWeek(anchor, { weekStartsOn: 0 });
      const e = endOfWeek(anchor, { weekStartsOn: 0 });
      return {
        windowStart: startOfDay(s).toISOString(),
        windowEnd: addDays(startOfDay(e), 1).toISOString(),
      };
    }
    return {
      windowStart: startOfDay(anchor).toISOString(),
      windowEnd: addDays(startOfDay(anchor), 1).toISOString(),
    };
  }, [mode, anchor]);

  // Local filter state — type chip multi-select + free-text search.
  // Type chips combine with the parent-driven `eventType` prop, but the
  // local chips win if both set (parent prop is the legacy CSV path).
  const [typeFilter, setTypeFilter] = useState<Set<CalendarEventType>>(new Set());
  const [searchInput, setSearchInput] = useState("");

  const effectiveTypeCsv = typeFilter.size > 0
    ? Array.from(typeFilter).join(",")
    : eventType;

  const { data, isLoading } = useScheduledEvents({
    start: windowStart,
    end: windowEnd,
    event_type: effectiveTypeCsv,
  });

  // Apply free-text search client-side (small dataset; the server
  // doesn't expose a `q` param on /scheduled). Match across title,
  // description, location, entity_label.
  const filteredByDate = useMemo(() => {
    const src = data?.by_date ?? {};
    const q = searchInput.trim().toLowerCase();
    if (!q) return src;
    const out: Record<string, CalendarScheduledEvent[]> = {};
    for (const [date, evs] of Object.entries(src)) {
      const matches = evs.filter((e) => {
        const haystack = [
          e.title,
          e.description ?? "",
          e.location ?? "",
          e.entity_label ?? "",
        ].join(" ").toLowerCase();
        return haystack.includes(q);
      });
      if (matches.length > 0) out[date] = matches;
    }
    return out;
  }, [data, searchInput]);

  return (
    <div className="rounded-2xl border border-border/30 bg-card/40 overflow-hidden">
      <ScheduleHeader
        mode={mode}
        onModeChange={onModeChange}
        anchor={anchor}
        onAnchorChange={onAnchorChange}
        total={data?.total ?? 0}
        byType={data?.by_type ?? {}}
      />
      <ScheduleFilterStrip
        typeFilter={typeFilter}
        onToggleType={(t) => setTypeFilter((prev) => {
          const next = new Set(prev);
          if (next.has(t)) next.delete(t); else next.add(t);
          return next;
        })}
        onClearTypes={() => setTypeFilter(new Set())}
        searchInput={searchInput}
        onSearchChange={setSearchInput}
        byType={data?.by_type ?? {}}
      />
      {mode === "month" && (
        <MonthGrid
          anchor={anchor}
          byDate={filteredByDate}
          onSelect={(d) => {
            // Default new-event time = noon local on the clicked day.
            const noon = new Date(d);
            noon.setHours(12, 0, 0, 0);
            onCreate(noon.toISOString());
          }}
          onEvent={onEdit}
          isLoading={isLoading}
        />
      )}
      {mode === "week" && (
        <WeekGrid
          anchor={anchor}
          byDate={filteredByDate}
          onSlot={(slotIso) => onCreate(slotIso)}
          onEvent={onEdit}
        />
      )}
      {mode === "day" && (
        <DayGrid
          anchor={anchor}
          events={filteredByDate[format(anchor, "yyyy-MM-dd")] ?? []}
          onSlot={(slotIso) => onCreate(slotIso)}
          onEvent={onEdit}
        />
      )}
    </div>
  );
}

// ── Filter strip ────────────────────────────────────────────────────

function ScheduleFilterStrip({
  typeFilter, onToggleType, onClearTypes, searchInput, onSearchChange, byType,
}: {
  typeFilter: Set<CalendarEventType>;
  onToggleType: (t: CalendarEventType) => void;
  onClearTypes: () => void;
  searchInput: string;
  onSearchChange: (v: string) => void;
  byType: Record<string, number>;
}) {
  const anyTypeFilter = typeFilter.size > 0;
  return (
    <div className="px-3 py-2 border-b border-border/15 bg-card/30 flex items-center flex-wrap gap-2">
      <div className="flex items-center gap-1 flex-wrap">
        {EVENT_TYPES_ORDERED.map((t) => {
          const cls = eventClasses(EVENT_TYPE_DEFAULT_COLOR[t]);
          const Icon = EVENT_TYPE_ICON[t];
          const active = typeFilter.has(t);
          const count = byType[t] ?? 0;
          // Skip chips for types with 0 events when no filter active
          // — keeps the strip from being noisy.
          if (count === 0 && !active && !anyTypeFilter) return null;
          return (
            <button
              key={t}
              onClick={() => onToggleType(t)}
              className={cn(
                "inline-flex items-center gap-1 rounded-md border px-1.5 py-0.5 text-[10px] transition-all",
                active
                  ? cn(cls.bg, cls.border, cls.text, "ring-1", cls.ring)
                  : "border-border/25 text-muted-foreground hover:text-foreground hover:bg-muted/15",
              )}
            >
              <Icon className="h-2.5 w-2.5" />
              {EVENT_TYPE_LABEL[t]}
              {count > 0 && (
                <span className="opacity-70 tabular-nums">{count}</span>
              )}
            </button>
          );
        })}
        {anyTypeFilter && (
          <button
            onClick={onClearTypes}
            className="inline-flex items-center gap-0.5 text-[10px] text-muted-foreground/60 hover:text-foreground"
          >
            <X className="h-2.5 w-2.5" /> clear
          </button>
        )}
      </div>
      <div className="flex-1" />
      <div className="relative w-full sm:w-56">
        <Search className="absolute left-2 top-1/2 -translate-y-1/2 h-3 w-3 text-muted-foreground/55" />
        <Input
          value={searchInput}
          onChange={(e) => onSearchChange(e.target.value)}
          placeholder="Search title, location, linked entity..."
          className="pl-7 h-7 text-[11px]"
        />
        {searchInput && (
          <button
            onClick={() => onSearchChange("")}
            className="absolute right-2 top-1/2 -translate-y-1/2 text-muted-foreground/60 hover:text-foreground"
          >
            <X className="h-2.5 w-2.5" />
          </button>
        )}
      </div>
    </div>
  );
}

// ── Conflict layout helper ──────────────────────────────────────────
// Group overlapping events into "tracks" so the Week/Day grids can lay
// them out side-by-side instead of stacking on top. Algorithm: sort by
// start, greedily assign each event to the lowest-numbered track whose
// last event ends before this one starts. Returns the same events with
// `_track` + `_trackCount` annotations for the renderer.

interface PositionedEvent extends CalendarScheduledEvent {
  _track: number;
  _trackCount: number;
}

function layoutEvents(events: CalendarScheduledEvent[]): PositionedEvent[] {
  if (events.length === 0) return [];
  type Cluster = {
    events: CalendarScheduledEvent[];
    trackEnds: Date[]; // last end-time per track
    tracks: number[]; // assigned track for each event in order
  };

  // First pass: group into clusters of mutually-overlapping events.
  const sorted = [...events].sort((a, b) => parseISO(a.start_at).getTime() - parseISO(b.start_at).getTime());
  const clusters: Cluster[] = [];
  for (const ev of sorted) {
    const start = parseISO(ev.start_at);
    const end = ev.end_at ? parseISO(ev.end_at) : new Date(start.getTime() + 60 * 60 * 1000);
    let placed = false;
    if (clusters.length > 0) {
      const cur = clusters[clusters.length - 1];
      // Cluster max-end among ALL its events (not just last track).
      const clusterMaxEnd = cur.trackEnds.reduce(
        (m, d) => (d.getTime() > m.getTime() ? d : m),
        new Date(0),
      );
      if (start.getTime() < clusterMaxEnd.getTime()) {
        cur.events.push(ev);
        // Find first track whose last end is <= start.
        let trackIdx = cur.trackEnds.findIndex((te) => te.getTime() <= start.getTime());
        if (trackIdx === -1) {
          trackIdx = cur.trackEnds.length;
          cur.trackEnds.push(end);
        } else {
          cur.trackEnds[trackIdx] = end;
        }
        cur.tracks.push(trackIdx);
        placed = true;
      }
    }
    if (!placed) {
      clusters.push({ events: [ev], trackEnds: [end], tracks: [0] });
    }
  }

  const positioned: PositionedEvent[] = [];
  for (const c of clusters) {
    const trackCount = c.trackEnds.length;
    c.events.forEach((ev, i) => {
      positioned.push({
        ...ev,
        _track: c.tracks[i],
        _trackCount: trackCount,
      });
    });
  }
  return positioned;
}

// ── Header ──────────────────────────────────────────────────────────

function ScheduleHeader({
  mode, onModeChange, anchor, onAnchorChange, total, byType,
}: {
  mode: ScheduleMode;
  onModeChange: (m: ScheduleMode) => void;
  anchor: Date;
  onAnchorChange: (d: Date) => void;
  total: number;
  byType: Record<string, number>;
}) {
  const titleFmt = mode === "month" ? "MMMM yyyy" : mode === "week" ? "MMM d, yyyy" : "EEE, MMM d, yyyy";
  const subtitleFmt = mode === "week"
    ? `Week of ${format(startOfWeek(anchor, { weekStartsOn: 0 }), "MMM d")} – ${format(endOfWeek(anchor, { weekStartsOn: 0 }), "MMM d")}`
    : null;

  function nav(dir: -1 | 1) {
    if (mode === "month") onAnchorChange(dir > 0 ? addMonths(anchor, 1) : subMonths(anchor, 1));
    else if (mode === "week") onAnchorChange(dir > 0 ? addWeeks(anchor, 1) : subWeeks(anchor, 1));
    else onAnchorChange(addDays(anchor, dir));
  }

  return (
    <div className="px-4 py-3 border-b border-border/20 bg-card/50 flex items-center justify-between gap-3 flex-wrap">
      <div className="flex items-center gap-3">
        <div className="flex items-center gap-1">
          <Button variant="outline" size="icon" className="h-7 w-7" onClick={() => nav(-1)}>
            <ChevronLeft className="h-4 w-4" />
          </Button>
          <Button variant="outline" size="sm" className="h-7 px-2 text-[11px]" onClick={() => onAnchorChange(new Date())}>
            Today
          </Button>
          <Button variant="outline" size="icon" className="h-7 w-7" onClick={() => nav(1)}>
            <ChevronRight className="h-4 w-4" />
          </Button>
        </div>
        <div className="leading-tight">
          <h2 className="text-sm font-semibold text-foreground tabular-nums">{format(anchor, titleFmt)}</h2>
          {subtitleFmt && (
            <p className="text-[10px] text-muted-foreground/60 tabular-nums">{subtitleFmt}</p>
          )}
        </div>
      </div>

      <div className="flex items-center gap-3">
        {total > 0 && (
          <div className="hidden md:flex items-center gap-1.5 text-[10px] text-muted-foreground">
            <span className="tabular-nums font-semibold text-foreground">{total}</span>
            <span>events ·</span>
            {Object.entries(byType)
              .sort(([, a], [, b]) => b - a)
              .slice(0, 4)
              .map(([t, n]) => {
                const cls = eventClasses(EVENT_TYPE_DEFAULT_COLOR[t as keyof typeof EVENT_TYPE_DEFAULT_COLOR]);
                return (
                  <span key={t} className={cn("inline-flex items-center gap-0.5", cls.text)}>
                    <span className={cn("h-1.5 w-1.5 rounded-full", cls.bgSolid)} />
                    {n}
                  </span>
                );
              })}
          </div>
        )}
        <div className="flex items-center rounded-lg border border-border/30 overflow-hidden">
          {(["month", "week", "day"] as const).map((m) => (
            <button
              key={m}
              onClick={() => onModeChange(m)}
              className={cn(
                "px-2.5 py-1 text-[11px] font-medium transition-colors capitalize",
                mode === m
                  ? "bg-primary/15 text-primary"
                  : "text-muted-foreground hover:text-foreground hover:bg-muted/20",
              )}
            >
              {m}
            </button>
          ))}
        </div>
      </div>
    </div>
  );
}

// ── Month grid ──────────────────────────────────────────────────────

function MonthGrid({
  anchor, byDate, onSelect, onEvent, isLoading,
}: {
  anchor: Date;
  byDate: Record<string, CalendarScheduledEvent[]>;
  onSelect: (d: Date) => void;
  onEvent: (e: CalendarScheduledEvent) => void;
  isLoading: boolean;
}) {
  const days = useMemo(() => eachDayOfInterval({
    start: startOfWeek(startOfMonth(anchor), { weekStartsOn: 0 }),
    end: endOfWeek(endOfMonth(anchor), { weekStartsOn: 0 }),
  }), [anchor]);

  return (
    <div>
      <div className="grid grid-cols-7 border-b border-border/15 bg-card/40">
        {["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"].map((d) => (
          <div
            key={d}
            className="px-2 py-2 text-[10px] font-semibold uppercase tracking-wider text-muted-foreground/70 text-center"
          >
            {d}
          </div>
        ))}
      </div>
      <div className="p-2 grid grid-cols-7 gap-1.5">
        {isLoading
          ? Array.from({ length: 35 }).map((_, i) => (
              <div key={i} className="h-[120px] rounded-xl bg-muted/15 animate-pulse" />
            ))
          : days.map((d) => {
              const key = format(d, "yyyy-MM-dd");
              const evs = byDate[key] ?? [];
              const inMonth = isSameMonth(d, anchor);
              const today = isToday(d);
              return (
                <motion.div
                  key={key}
                  whileHover={{ scale: 1.005 }}
                  className={cn(
                    "group relative h-[120px] rounded-xl border overflow-hidden flex flex-col text-left transition-all",
                    inMonth ? "border-border/30 bg-card/40" : "border-border/15 bg-card/15 opacity-60",
                    today && "border-primary/40",
                  )}
                >
                  <button
                    onClick={() => onSelect(d)}
                    className="w-full px-2 pt-1.5 pb-0.5 flex items-center justify-between text-left"
                  >
                    <span className={cn(
                      "text-[12px] font-semibold tabular-nums",
                      today ? "text-primary" : inMonth ? "text-foreground" : "text-muted-foreground/50",
                    )}>{d.getDate()}</span>
                    {today && (
                      <span className="text-[8px] font-bold uppercase tracking-wider text-primary bg-primary/15 px-1 py-0.5 rounded">
                        Today
                      </span>
                    )}
                  </button>
                  <div className="flex-1 px-1.5 pb-1.5 space-y-1 overflow-hidden">
                    {evs.slice(0, 3).map((ev) => {
                      const cls = eventClasses(ev.color);
                      const Icon = EVENT_TYPE_ICON[ev.event_type];
                      return (
                        <button
                          key={ev.id}
                          onClick={() => onEvent(ev)}
                          className={cn(
                            "w-full text-left flex items-center gap-1 rounded px-1.5 py-0.5 border text-[10px]",
                            cls.bg, cls.border, cls.text,
                          )}
                          title={`${format(parseISO(ev.start_at), "h:mm a")} — ${ev.title}`}
                        >
                          <Icon className="h-2.5 w-2.5 shrink-0" />
                          <span className="truncate">
                            <span className="opacity-70 mr-1 tabular-nums">{format(parseISO(ev.start_at), "h:mma").toLowerCase()}</span>
                            {ev.title}
                          </span>
                        </button>
                      );
                    })}
                    {evs.length > 3 && (
                      <button
                        onClick={() => onSelect(d)}
                        className="text-[9px] text-muted-foreground/60 pl-1 hover:text-foreground"
                      >
                        +{evs.length - 3} more
                      </button>
                    )}
                    {evs.length === 0 && inMonth && (
                      <button
                        onClick={() => onSelect(d)}
                        className="opacity-0 group-hover:opacity-100 inline-flex items-center gap-1 text-[10px] text-muted-foreground/60 hover:text-primary transition-opacity"
                      >
                        <Plus className="h-2.5 w-2.5" /> Add
                      </button>
                    )}
                  </div>
                </motion.div>
              );
            })}
      </div>
    </div>
  );
}

// ── Week grid ───────────────────────────────────────────────────────

function WeekGrid({
  anchor, byDate, onSlot, onEvent,
}: {
  anchor: Date;
  byDate: Record<string, CalendarScheduledEvent[]>;
  onSlot: (iso: string) => void;
  onEvent: (e: CalendarScheduledEvent) => void;
}) {
  const days = useMemo(() => eachDayOfInterval({
    start: startOfWeek(anchor, { weekStartsOn: 0 }),
    end: endOfWeek(anchor, { weekStartsOn: 0 }),
  }), [anchor]);

  const totalHours = HOURS_END - HOURS_START;
  const gridHeight = totalHours * HOUR_HEIGHT_PX;

  return (
    <div>
      {/* Day header row */}
      <div className="grid grid-cols-[56px_repeat(7,minmax(0,1fr))] border-b border-border/15 bg-card/40">
        <div />
        {days.map((d) => {
          const today = isToday(d);
          return (
            <div
              key={d.toISOString()}
              className={cn(
                "px-2 py-2 text-center border-l border-border/15",
                today && "bg-primary/5",
              )}
            >
              <p className={cn("text-[10px] uppercase tracking-wider", today ? "text-primary" : "text-muted-foreground/70")}>
                {format(d, "EEE")}
              </p>
              <p className={cn("text-sm font-bold tabular-nums", today ? "text-primary" : "text-foreground")}>
                {format(d, "d")}
              </p>
            </div>
          );
        })}
      </div>

      {/* Hour grid */}
      <div className="grid grid-cols-[56px_repeat(7,minmax(0,1fr))] relative" style={{ height: gridHeight }}>
        {/* Hour rail */}
        <div className="border-r border-border/15">
          {Array.from({ length: totalHours }).map((_, i) => {
            const hour = HOURS_START + i;
            return (
              <div
                key={hour}
                className="text-[9px] text-muted-foreground/55 px-1.5 tabular-nums text-right pt-0.5"
                style={{ height: HOUR_HEIGHT_PX }}
              >
                {format(new Date(2000, 0, 1, hour), "h a")}
              </div>
            );
          })}
        </div>

        {days.map((d) => {
          const key = format(d, "yyyy-MM-dd");
          const evs = (byDate[key] ?? []).filter((ev) => !ev.all_day);
          const allDayEvs = (byDate[key] ?? []).filter((ev) => ev.all_day);
          const today = isToday(d);
          return (
            <div
              key={key}
              className={cn(
                "relative border-l border-border/15",
                today && "bg-primary/5",
              )}
              onClick={(e) => {
                // Only fire when clicking the column background, not a child button.
                if (e.target !== e.currentTarget) return;
                const rect = (e.currentTarget as HTMLDivElement).getBoundingClientRect();
                const offsetMin = ((e.clientY - rect.top) / HOUR_HEIGHT_PX) * 60;
                const totalMin = HOURS_START * 60 + offsetMin;
                const slot = new Date(d);
                slot.setHours(0, 0, 0, 0);
                slot.setMinutes(Math.round(totalMin / 30) * 30); // snap to 30 min
                onSlot(slot.toISOString());
              }}
            >
              {/* Hour gridlines */}
              {Array.from({ length: totalHours }).map((_, i) => (
                <div
                  key={i}
                  className="border-b border-border/10"
                  style={{ height: HOUR_HEIGHT_PX }}
                />
              ))}

              {/* All-day rail (top) */}
              {allDayEvs.length > 0 && (
                <div className="absolute top-0.5 left-0.5 right-0.5 space-y-0.5 z-10">
                  {allDayEvs.map((ev) => {
                    const cls = eventClasses(ev.color);
                    const Icon = EVENT_TYPE_ICON[ev.event_type];
                    return (
                      <button
                        key={ev.id}
                        onClick={(e) => { e.stopPropagation(); onEvent(ev); }}
                        className={cn(
                          "w-full text-left flex items-center gap-1 rounded px-1.5 py-0.5 border text-[10px]",
                          cls.bg, cls.border, cls.text,
                        )}
                      >
                        <Icon className="h-2.5 w-2.5 shrink-0" />
                        <span className="truncate">{ev.title}</span>
                      </button>
                    );
                  })}
                </div>
              )}

              {/* Timed events with conflict-aware track layout */}
              {layoutEvents(evs).map((ev) => {
                const start = parseISO(ev.start_at);
                const end = ev.end_at ? parseISO(ev.end_at) : new Date(start.getTime() + 60 * 60 * 1000);
                if (!isSameDay(start, d)) return null;
                const startMin = start.getHours() * 60 + start.getMinutes();
                const endMin = end.getHours() * 60 + end.getMinutes();
                const top = ((startMin - HOURS_START * 60) / 60) * HOUR_HEIGHT_PX;
                const height = Math.max(((endMin - startMin) / 60) * HOUR_HEIGHT_PX, 22);
                if (top + height < 0 || top > gridHeight) return null;
                const cls = eventClasses(ev.color);
                const Icon = EVENT_TYPE_ICON[ev.event_type];
                // Track-positioned width + horizontal offset so
                // overlapping events share the column horizontally.
                const widthPct = 100 / ev._trackCount;
                const leftPct = ev._track * widthPct;
                return (
                  <button
                    key={ev.id}
                    onClick={(e) => { e.stopPropagation(); onEvent(ev); }}
                    className={cn(
                      "absolute rounded-md border px-1.5 py-1 text-left overflow-hidden text-[10px]",
                      cls.bg, cls.border, cls.text, "hover:ring-1 hover:z-10", cls.ring,
                    )}
                    style={{
                      top,
                      height,
                      left: `calc(${leftPct}% + 2px)`,
                      width: `calc(${widthPct}% - 4px)`,
                    }}
                  >
                    <div className="flex items-center gap-1">
                      <Icon className="h-2.5 w-2.5 shrink-0" />
                      <span className="font-semibold truncate">{ev.title}</span>
                    </div>
                    <p className="opacity-75 tabular-nums text-[9px] mt-0.5">
                      {format(start, "h:mma").toLowerCase()}
                      {ev.end_at && ` – ${format(end, "h:mma").toLowerCase()}`}
                    </p>
                  </button>
                );
              })}
            </div>
          );
        })}
      </div>
    </div>
  );
}

// ── Day grid ────────────────────────────────────────────────────────

function DayGrid({
  anchor, events, onSlot, onEvent,
}: {
  anchor: Date;
  events: CalendarScheduledEvent[];
  onSlot: (iso: string) => void;
  onEvent: (e: CalendarScheduledEvent) => void;
}) {
  const totalHours = HOURS_END - HOURS_START;
  const gridHeight = totalHours * HOUR_HEIGHT_PX;
  const allDay = events.filter((e) => e.all_day);
  const timed = events.filter((e) => !e.all_day);

  return (
    <div>
      {allDay.length > 0 && (
        <div className="px-3 py-2 border-b border-border/15 space-y-1">
          <p className="text-[10px] uppercase tracking-wider text-muted-foreground/60">All-day</p>
          <div className="flex flex-wrap gap-1">
            {allDay.map((ev) => {
              const cls = eventClasses(ev.color);
              const Icon = EVENT_TYPE_ICON[ev.event_type];
              return (
                <button
                  key={ev.id}
                  onClick={() => onEvent(ev)}
                  className={cn(
                    "inline-flex items-center gap-1 rounded-lg border px-2 py-1 text-[11px]",
                    cls.bg, cls.border, cls.text,
                  )}
                >
                  <Icon className="h-3 w-3" />
                  {ev.title}
                </button>
              );
            })}
          </div>
        </div>
      )}

      <div className="grid grid-cols-[64px_1fr] relative" style={{ height: gridHeight }}>
        <div className="border-r border-border/15">
          {Array.from({ length: totalHours }).map((_, i) => {
            const hour = HOURS_START + i;
            return (
              <div
                key={hour}
                className="text-[10px] text-muted-foreground/55 px-2 tabular-nums text-right pt-0.5"
                style={{ height: HOUR_HEIGHT_PX }}
              >
                {format(new Date(2000, 0, 1, hour), "h a")}
              </div>
            );
          })}
        </div>
        <div
          className="relative"
          onClick={(e) => {
            if (e.target !== e.currentTarget) return;
            const rect = (e.currentTarget as HTMLDivElement).getBoundingClientRect();
            const offsetMin = ((e.clientY - rect.top) / HOUR_HEIGHT_PX) * 60;
            const totalMin = HOURS_START * 60 + offsetMin;
            const slot = new Date(anchor);
            slot.setHours(0, 0, 0, 0);
            slot.setMinutes(Math.round(totalMin / 30) * 30);
            onSlot(slot.toISOString());
          }}
        >
          {Array.from({ length: totalHours }).map((_, i) => (
            <div
              key={i}
              className="border-b border-border/10"
              style={{ height: HOUR_HEIGHT_PX }}
            />
          ))}
          {layoutEvents(timed).map((ev) => {
            const start = parseISO(ev.start_at);
            const end = ev.end_at ? parseISO(ev.end_at) : new Date(start.getTime() + 60 * 60 * 1000);
            const startMin = start.getHours() * 60 + start.getMinutes();
            const endMin = end.getHours() * 60 + end.getMinutes();
            const top = ((startMin - HOURS_START * 60) / 60) * HOUR_HEIGHT_PX;
            const height = Math.max(((endMin - startMin) / 60) * HOUR_HEIGHT_PX, 28);
            if (top + height < 0 || top > gridHeight) return null;
            const cls = eventClasses(ev.color);
            const Icon = EVENT_TYPE_ICON[ev.event_type];
            const widthPct = 100 / ev._trackCount;
            const leftPct = ev._track * widthPct;
            return (
              <button
                key={ev.id}
                onClick={(e) => { e.stopPropagation(); onEvent(ev); }}
                className={cn(
                  "absolute rounded-lg border px-2 py-1.5 text-left overflow-hidden",
                  cls.bg, cls.border, cls.text, "hover:ring-1 hover:z-10", cls.ring,
                )}
                style={{
                  top,
                  height,
                  left: `calc(${leftPct}% + 4px)`,
                  width: `calc(${widthPct}% - 8px)`,
                }}
              >
                <div className="flex items-center gap-1.5">
                  <Icon className="h-3 w-3 shrink-0" />
                  <span className="text-xs font-semibold truncate">{ev.title}</span>
                </div>
                <p className="text-[10px] opacity-75 tabular-nums mt-0.5">
                  {format(start, "h:mm a")}
                  {ev.end_at && ` – ${format(end, "h:mm a")}`}
                </p>
                {ev.location && (
                  <p className="text-[9px] opacity-60 truncate mt-0.5">{ev.location}</p>
                )}
                {ev.entity_type && ev.entity_label && (
                  <div className="mt-1">
                    <EventEntityBadge
                      entityType={ev.entity_type}
                      entityLabel={ev.entity_label}
                      entityLink={ev.entity_link}
                      variant="compact"
                    />
                  </div>
                )}
              </button>
            );
          })}
        </div>
      </div>
    </div>
  );
}
