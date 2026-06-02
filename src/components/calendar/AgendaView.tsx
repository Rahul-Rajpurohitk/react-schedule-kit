/**
 * AgendaView — list-style agenda grouped by Today / Tomorrow / This week / Next week.
 *
 * Uses /calendar/agenda for the canonical bucket assignment so the view
 * stays in lock-step with the Today widget. Active-now and overdue
 * sections render at the top as urgent buckets.
 */
import { format, parseISO } from "date-fns";
import { Activity, AlertTriangle, Calendar as CalendarIcon, ChevronRight, Clock, Link as LinkIcon, MapPin, Sparkles } from "lucide-react";

import { cn } from "@/lib/utils";
import {
  type CalendarScheduledEvent,
  useAgenda,
} from "@/api/queries/useCalendar";
import { EVENT_TYPE_ICON, eventClasses } from "./eventStyles";
import { EventEntityBadge } from "./EventEntityBadge";
import { QuickActionMenu } from "./QuickActionMenu";

export interface AgendaViewProps {
  onEdit: (event: CalendarScheduledEvent) => void;
}

interface BucketDef {
  key: string;
  label: string;
  events: CalendarScheduledEvent[];
  tone: string;
  icon: typeof Activity;
}

export function AgendaView({ onEdit }: AgendaViewProps) {
  const { data, isLoading } = useAgenda();

  if (isLoading) {
    return (
      <div className="rounded-2xl border border-border/30 bg-card/40 p-6 space-y-3">
        {Array.from({ length: 5 }).map((_, i) => (
          <div key={i} className="h-12 rounded-lg bg-muted/15 animate-pulse" />
        ))}
      </div>
    );
  }

  const buckets: BucketDef[] = [
    { key: "active_now", label: "Happening now", events: data?.active_now ?? [], tone: "text-emerald-400", icon: Activity },
    { key: "overdue", label: "Overdue", events: data?.overdue ?? [], tone: "text-rose-400", icon: AlertTriangle },
    { key: "today", label: "Today", events: data?.today ?? [], tone: "text-primary", icon: Sparkles },
    { key: "tomorrow", label: "Tomorrow", events: data?.tomorrow ?? [], tone: "text-blue-400", icon: ChevronRight },
    { key: "this_week", label: "This week", events: data?.this_week ?? [], tone: "text-violet-400", icon: CalendarIcon },
    { key: "next_week", label: "Next week", events: data?.next_week ?? [], tone: "text-amber-400", icon: CalendarIcon },
  ];

  const total = buckets.reduce((s, b) => s + b.events.length, 0);
  if (total === 0) {
    return (
      <div className="rounded-2xl border border-border/30 bg-card/40 p-12 text-center">
        <CalendarIcon className="h-8 w-8 text-muted-foreground/30 mx-auto mb-2" />
        <p className="text-sm font-medium text-foreground/80">Nothing scheduled in the next 14 days</p>
        <p className="text-xs text-muted-foreground/60 mt-1">
          Use "+ New event" or accept an auto-suggestion to populate your agenda.
        </p>
      </div>
    );
  }

  return (
    <div className="space-y-3">
      {buckets.filter((b) => b.events.length > 0).map((b) => {
        const BIcon = b.icon;
        return (
          <section
            key={b.key}
            className="rounded-2xl border border-border/30 bg-card/40 overflow-hidden"
          >
            <header className="flex items-center justify-between px-4 py-2.5 border-b border-border/20 bg-card/50">
              <div className="flex items-center gap-2">
                <BIcon className={cn("h-3.5 w-3.5", b.tone)} />
                <h3 className={cn("text-xs font-semibold uppercase tracking-wider", b.tone)}>{b.label}</h3>
                <span className="text-[10px] text-muted-foreground/55 tabular-nums">
                  {b.events.length} event{b.events.length === 1 ? "" : "s"}
                </span>
              </div>
            </header>
            <ul className="divide-y divide-border/15">
              {b.events.map((ev) => (
                <AgendaRow key={ev.id} event={ev} onClick={() => onEdit(ev)} />
              ))}
            </ul>
          </section>
        );
      })}
    </div>
  );
}

function AgendaRow({ event, onClick }: { event: CalendarScheduledEvent; onClick: () => void }) {
  const cls = eventClasses(event.color);
  const Icon = EVENT_TYPE_ICON[event.event_type];
  const start = parseISO(event.start_at);
  const end = event.end_at ? parseISO(event.end_at) : null;

  return (
    <li className="relative group">
      <button
        onClick={onClick}
        className="w-full flex items-start gap-3 px-4 py-3 text-left hover:bg-muted/15 transition-colors"
      >
        {/* Time column */}
        <div className="w-20 shrink-0 pt-0.5">
          <p className="text-xs font-semibold text-foreground tabular-nums">
            {event.all_day ? "All day" : format(start, "h:mm a")}
          </p>
          {!event.all_day && end && (
            <p className="text-[10px] text-muted-foreground/55 tabular-nums">
              – {format(end, "h:mm a")}
            </p>
          )}
          <p className="text-[10px] text-muted-foreground/50 tabular-nums">
            {format(start, "EEE, MMM d")}
          </p>
        </div>

        {/* Type chip + title + meta */}
        <div className="flex-1 min-w-0">
          <div className="flex items-center gap-2 mb-0.5">
            <span className={cn("inline-flex items-center gap-1 rounded-md border px-1.5 py-0.5 text-[10px] font-medium", cls.bg, cls.border, cls.text)}>
              <Icon className="h-2.5 w-2.5" />
              {event.event_type_label}
            </span>
            {event.priority !== "normal" && (
              <span className={cn(
                "text-[10px] font-medium uppercase tracking-wider",
                event.priority === "critical" ? "text-red-400" :
                event.priority === "high" ? "text-amber-400" : "text-slate-400",
              )}>
                {event.priority}
              </span>
            )}
            {event.status === "completed" && (
              <span className="text-[10px] text-emerald-400">✓ Completed</span>
            )}
          </div>
          <p className="text-sm font-medium text-foreground truncate">{event.title}</p>
          {event.description && (
            <p className="text-[11px] text-muted-foreground/70 line-clamp-1 mt-0.5">{event.description}</p>
          )}
          {event.entity_type && event.entity_label && (
            <div className="mt-1">
              <EventEntityBadge
                entityType={event.entity_type}
                entityLabel={event.entity_label}
                entityLink={event.entity_link}
              />
            </div>
          )}
          <div className="flex items-center flex-wrap gap-x-3 gap-y-0.5 mt-1 text-[10px] text-muted-foreground/65">
            {event.location && (
              <span className="inline-flex items-center gap-1">
                <MapPin className="h-2.5 w-2.5" />
                {event.location}
              </span>
            )}
            {event.video_link && (
              <a
                href={event.video_link}
                target="_blank"
                rel="noreferrer"
                onClick={(e) => e.stopPropagation()}
                className="inline-flex items-center gap-1 hover:text-primary"
              >
                <LinkIcon className="h-2.5 w-2.5" />
                Join
              </a>
            )}
            {event.reminder_minutes != null && (
              <span className="inline-flex items-center gap-1">
                <Clock className="h-2.5 w-2.5" />
                {event.reminder_minutes}m before
              </span>
            )}
          </div>
        </div>

        <ChevronRight className="h-4 w-4 text-muted-foreground/40 mt-1 shrink-0" />
      </button>
      {/* Quick actions overlay — positioned absolutely so they don't
          steal the row click; opacity ramps up on row hover. */}
      <div className="absolute right-3 top-3 opacity-0 group-hover:opacity-100 transition-opacity">
        <QuickActionMenu event={event} />
      </div>
    </li>
  );
}
