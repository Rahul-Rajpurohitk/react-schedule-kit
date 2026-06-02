/**
 * TodayPanel — compact "what's on my plate right now" widget that lives
 * at the top of the Schedule + Agenda views. Three sections:
 *
 *   1. Active now    — events whose [start, end) bracket the current instant.
 *   2. Up next       — first 3 future events from today (or tomorrow if empty).
 *   3. Counts strip  — total / today / overdue / this-week roll-ups.
 */
import { differenceInMinutes, format, parseISO } from "date-fns";
import { Activity, AlertTriangle, ChevronRight, Clock, Flame, Sparkles } from "lucide-react";

import { cn } from "@/lib/utils";
import { type CalendarScheduledEvent, useAgenda } from "@/api/queries/useCalendar";
import { EVENT_TYPE_ICON, eventClasses } from "./eventStyles";
import { EventEntityBadge } from "./EventEntityBadge";
import { QuickActionMenu } from "./QuickActionMenu";

export interface TodayPanelProps {
  onEdit: (event: CalendarScheduledEvent) => void;
  onCreate: () => void;
}

export function TodayPanel({ onEdit, onCreate }: TodayPanelProps) {
  const { data, isLoading } = useAgenda();
  if (isLoading) {
    return (
      <div className="rounded-2xl border border-border/30 bg-card/40 p-4">
        <div className="h-5 w-40 bg-muted/20 rounded animate-pulse" />
        <div className="grid grid-cols-3 gap-2 mt-3">
          {Array.from({ length: 3 }).map((_, i) => (
            <div key={i} className="h-16 rounded-lg bg-muted/15 animate-pulse" />
          ))}
        </div>
      </div>
    );
  }

  const c = data?.counts ?? { active_now: 0, overdue: 0, today: 0, tomorrow: 0, this_week: 0, next_week: 0, total: 0 };
  // Up-next list: prefer today's remaining; if today is empty, slip into tomorrow.
  const upNext = (data?.today ?? []).length > 0
    ? (data?.today ?? []).slice(0, 3)
    : (data?.tomorrow ?? []).slice(0, 3);
  const upNextLabel = (data?.today ?? []).length > 0 ? "Up next today" : "Tomorrow's first events";

  return (
    <div className="rounded-2xl border border-border/30 bg-gradient-to-br from-card via-card/85 to-card/60 p-4 space-y-4">
      <div className="flex items-center justify-between gap-3 flex-wrap">
        <div className="flex items-center gap-3">
          <div className="h-10 w-10 rounded-xl bg-gradient-to-br from-primary/25 to-violet-500/20 border border-primary/20 flex items-center justify-center">
            <Sparkles className="h-4 w-4 text-primary" />
          </div>
          <div>
            <p className="text-[10px] uppercase tracking-wider text-muted-foreground/60">On deck</p>
            <p className="text-base font-bold text-foreground tabular-nums">
              {format(new Date(data?.now ?? Date.now()), "EEEE, MMM d")}
            </p>
          </div>
        </div>

        {/* Counts strip */}
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 flex-1 max-w-xl">
          <CountTile icon={Activity} label="Now" value={c.active_now} accent={c.active_now > 0 ? "emerald" : "muted"} />
          <CountTile icon={AlertTriangle} label="Overdue" value={c.overdue} accent={c.overdue > 0 ? "rose" : "muted"} />
          <CountTile icon={Sparkles} label="Today" value={c.today} accent={c.today > 0 ? "primary" : "muted"} />
          <CountTile icon={Flame} label="This week" value={c.this_week + c.tomorrow} accent="amber" />
        </div>

        <button
          onClick={onCreate}
          className="text-[11px] font-medium px-3 py-1.5 rounded-lg bg-primary/10 text-primary border border-primary/30 hover:bg-primary/20 transition-colors"
        >
          + New event
        </button>
      </div>

      {(data?.active_now ?? []).length > 0 && (
        <div className="rounded-xl border border-emerald-500/30 bg-emerald-500/5 p-3 space-y-2">
          <div className="flex items-center gap-1.5">
            <Activity className="h-3 w-3 text-emerald-400 animate-pulse" />
            <p className="text-[10px] uppercase tracking-wider text-emerald-300 font-semibold">Live now</p>
          </div>
          <ul className="space-y-1">
            {(data?.active_now ?? []).map((ev) => (
              <CompactRow key={ev.id} event={ev} onClick={() => onEdit(ev)} prefix="now" />
            ))}
          </ul>
        </div>
      )}

      <div className="space-y-2">
        <p className="text-[10px] uppercase tracking-wider text-muted-foreground/60">{upNextLabel}</p>
        {upNext.length === 0 ? (
          <p className="text-xs text-muted-foreground/65 italic px-1">
            No events on deck — quiet day. Use auto-suggestions or "+ New event" to populate.
          </p>
        ) : (
          <ul className="space-y-1">
            {upNext.map((ev) => {
              const start = parseISO(ev.start_at);
              const minsAway = differenceInMinutes(start, new Date());
              const prefix = minsAway < 0 ? "now" : minsAway < 60 ? `in ${minsAway}m` : minsAway < 1440 ? `in ${Math.round(minsAway / 60)}h` : format(start, "EEE h:mma").toLowerCase();
              return <CompactRow key={ev.id} event={ev} onClick={() => onEdit(ev)} prefix={prefix} />;
            })}
          </ul>
        )}
      </div>

      {(data?.overdue ?? []).length > 0 && (
        <div className="rounded-xl border border-rose-500/25 bg-rose-500/[0.04] p-3 space-y-2">
          <div className="flex items-center gap-1.5">
            <AlertTriangle className="h-3 w-3 text-rose-400" />
            <p className="text-[10px] uppercase tracking-wider text-rose-300 font-semibold">
              {data?.overdue.length} overdue — needs decision
            </p>
          </div>
          <ul className="space-y-1">
            {(data?.overdue ?? []).slice(0, 3).map((ev) => (
              <CompactRow key={ev.id} event={ev} onClick={() => onEdit(ev)} prefix="overdue" />
            ))}
          </ul>
        </div>
      )}
    </div>
  );
}

function CountTile({
  icon: Icon, label, value, accent = "muted",
}: {
  icon: typeof Activity;
  label: string;
  value: number;
  accent?: "primary" | "emerald" | "amber" | "rose" | "muted";
}) {
  const tone = {
    primary: "text-primary bg-primary/10 border-primary/25",
    emerald: "text-emerald-400 bg-emerald-500/10 border-emerald-500/25",
    amber: "text-amber-400 bg-amber-500/10 border-amber-500/25",
    rose: "text-rose-400 bg-rose-500/10 border-rose-500/25",
    muted: "text-muted-foreground bg-muted/15 border-border/30",
  }[accent];
  return (
    <div className={cn("rounded-lg border px-2.5 py-1.5 flex items-center gap-2", tone)}>
      <Icon className="h-3.5 w-3.5 shrink-0" />
      <div className="min-w-0">
        <p className="text-base font-bold tabular-nums leading-none">{value}</p>
        <p className="text-[9px] uppercase tracking-wider opacity-75 mt-0.5">{label}</p>
      </div>
    </div>
  );
}

function CompactRow({
  event, onClick, prefix,
}: {
  event: CalendarScheduledEvent;
  onClick: () => void;
  prefix?: string;
}) {
  const cls = eventClasses(event.color);
  const Icon = EVENT_TYPE_ICON[event.event_type];
  return (
    <li className="relative group">
      <button
        onClick={onClick}
        className={cn(
          "w-full flex items-center gap-2 rounded-lg border px-2.5 py-1.5 text-left transition-colors hover:bg-card/60",
          cls.border, "bg-card/40",
        )}
      >
        <span className={cn("h-7 w-7 rounded-md flex items-center justify-center shrink-0", cls.bg)}>
          <Icon className={cn("h-3.5 w-3.5", cls.text)} />
        </span>
        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-1.5 min-w-0">
            <p className="text-xs font-semibold text-foreground truncate">{event.title}</p>
            {event.entity_type && event.entity_label && (
              <EventEntityBadge
                entityType={event.entity_type}
                entityLabel={event.entity_label}
                entityLink={event.entity_link}
                variant="compact"
              />
            )}
          </div>
          <p className="text-[10px] text-muted-foreground/65 flex items-center gap-1.5">
            <Clock className="h-2.5 w-2.5" />
            <span className="tabular-nums">{format(parseISO(event.start_at), "h:mm a")}</span>
            {event.location && <span className="truncate">· {event.location}</span>}
          </p>
        </div>
        {prefix && (
          <span className={cn("text-[10px] font-medium tabular-nums shrink-0", cls.text)}>{prefix}</span>
        )}
        <ChevronRight className="h-3 w-3 text-muted-foreground/40 shrink-0" />
      </button>
      {/* Quick actions float top-right of the row, only visible on hover. */}
      <div className="absolute right-1 top-1 opacity-0 group-hover:opacity-100 transition-opacity">
        <QuickActionMenu event={event} />
      </div>
    </li>
  );
}
