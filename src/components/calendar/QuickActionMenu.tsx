/**
 * QuickActionMenu — popover-anchored shortcut bar attached to every
 * event row. Snooze 15m / Snooze 1h / Reschedule to tomorrow / Mark
 * complete / Delete.
 *
 * Wires straight into the existing useUpdateEvent / useCompleteEvent /
 * useDeleteEvent mutations so cache invalidation propagates everywhere
 * (Today widget, Agenda, Schedule, Suggestions all stay in sync).
 */
import { useState } from "react";
import { addDays, addMinutes, parseISO } from "date-fns";
import {
  AlarmClock,
  CalendarPlus,
  Check,
  ChevronsRight,
  Clock,
  MoreHorizontal,
  Trash2,
} from "lucide-react";

import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "@/components/ui/popover";
import { cn } from "@/lib/utils";
import {
  type CalendarScheduledEvent,
  useCompleteEvent,
  useDeleteEvent,
  useUpdateEvent,
} from "@/api/queries/useCalendar";

export interface QuickActionMenuProps {
  event: CalendarScheduledEvent;
  /** Where to anchor the popover (default top-right of trigger). */
  align?: "start" | "end" | "center";
  /** Optional slot — call after a successful action (close detail sheets, etc.). */
  onActionDone?: () => void;
}

export function QuickActionMenu({
  event, align = "end", onActionDone,
}: QuickActionMenuProps) {
  const [open, setOpen] = useState(false);
  const update = useUpdateEvent();
  const complete = useCompleteEvent();
  const remove = useDeleteEvent();
  const busy = update.isPending || complete.isPending || remove.isPending;

  function shift(minutes: number) {
    const start = parseISO(event.start_at);
    const end = event.end_at ? parseISO(event.end_at) : null;
    const newStart = addMinutes(start, minutes);
    const newEnd = end ? addMinutes(end, minutes) : null;
    update.mutate(
      {
        id: event.id,
        start_at: newStart.toISOString(),
        ...(newEnd ? { end_at: newEnd.toISOString() } : {}),
      },
      { onSuccess: () => { setOpen(false); onActionDone?.(); } },
    );
  }

  function toTomorrow() {
    const start = parseISO(event.start_at);
    const end = event.end_at ? parseISO(event.end_at) : null;
    const newStart = addDays(start, 1);
    const newEnd = end ? addDays(end, 1) : null;
    update.mutate(
      {
        id: event.id,
        start_at: newStart.toISOString(),
        ...(newEnd ? { end_at: newEnd.toISOString() } : {}),
      },
      { onSuccess: () => { setOpen(false); onActionDone?.(); } },
    );
  }

  function markComplete() {
    complete.mutate(event.id, {
      onSuccess: () => { setOpen(false); onActionDone?.(); },
    });
  }

  function doDelete() {
    if (!window.confirm("Delete this event? This can't be undone.")) return;
    remove.mutate(event.id, {
      onSuccess: () => { setOpen(false); onActionDone?.(); },
    });
  }

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger
        asChild
        // Stop propagation so clicking the trigger doesn't bubble up
        // to the row and open the EventComposer at the same time.
        onClick={(e) => { e.stopPropagation(); }}
      >
        <button
          type="button"
          className={cn(
            "h-6 w-6 inline-flex items-center justify-center rounded transition-colors",
            "text-muted-foreground/55 hover:text-foreground hover:bg-muted/30",
            open && "bg-muted/35 text-foreground",
          )}
          title="Quick actions"
        >
          <MoreHorizontal className="h-3.5 w-3.5" />
        </button>
      </PopoverTrigger>
      <PopoverContent
        align={align}
        side="bottom"
        sideOffset={4}
        className="w-44 p-1"
        onClick={(e) => e.stopPropagation()}
      >
        <ActionRow
          icon={AlarmClock}
          label="Snooze 15 min"
          onClick={() => shift(15)}
          disabled={busy}
        />
        <ActionRow
          icon={Clock}
          label="Snooze 1 hour"
          onClick={() => shift(60)}
          disabled={busy}
        />
        <ActionRow
          icon={CalendarPlus}
          label="Move to tomorrow"
          onClick={toTomorrow}
          disabled={busy}
        />
        <div className="my-0.5 h-px bg-border/30" />
        {event.status !== "completed" && (
          <ActionRow
            icon={Check}
            label="Mark complete"
            onClick={markComplete}
            disabled={busy}
            tone="emerald"
          />
        )}
        <ActionRow
          icon={ChevronsRight}
          label={event.priority === "high" ? "Lower to normal" : "Bump to high"}
          onClick={() =>
            update.mutate(
              {
                id: event.id,
                priority: event.priority === "high" ? "normal" : "high",
              },
              { onSuccess: () => { setOpen(false); onActionDone?.(); } },
            )
          }
          disabled={busy}
        />
        <div className="my-0.5 h-px bg-border/30" />
        <ActionRow
          icon={Trash2}
          label="Delete event"
          onClick={doDelete}
          disabled={busy}
          tone="rose"
        />
      </PopoverContent>
    </Popover>
  );
}

function ActionRow({
  icon: Icon, label, onClick, disabled, tone,
}: {
  icon: typeof AlarmClock;
  label: string;
  onClick: () => void;
  disabled?: boolean;
  tone?: "emerald" | "rose";
}) {
  const toneCls =
    tone === "emerald" ? "text-emerald-300 hover:bg-emerald-500/10" :
    tone === "rose" ? "text-rose-300 hover:bg-rose-500/10" :
    "text-foreground/85 hover:bg-muted/30";
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={disabled}
      className={cn(
        "w-full flex items-center gap-2 px-2 py-1.5 rounded text-[12px] transition-colors text-left",
        toneCls,
        disabled && "opacity-50 cursor-not-allowed",
      )}
    >
      <Icon className="h-3.5 w-3.5" />
      {label}
    </button>
  );
}
