/**
 * EventComposer — modal for creating + editing scheduled calendar events.
 *
 * Reusable across:
 *   - Schedule view (click empty day → create at that day's noon)
 *   - Agenda view (click "+ New event")
 *   - Auto-suggestion drawer ("Schedule it" → opens with prefilled values)
 *   - Job/Contact detail screens (Phase 2 — drop in via the same component)
 *
 * Behavior:
 *   - Mode `create` → POST /calendar/scheduled
 *   - Mode `edit`   → PATCH /calendar/scheduled/{id}, with Delete + Complete buttons
 *
 * Date/time handling:
 *   - The HTML <input type="datetime-local"> value is in the user's
 *     LOCAL timezone (no offset). We convert to UTC ISO on submit so
 *     the server stores TIMESTAMPTZ correctly.
 */
import { useEffect, useMemo, useState } from "react";
import { Loader2, Trash2, Check, Link2, MapPin, Bell, FileText, Calendar as CalendarIcon, AlertTriangle } from "lucide-react";
import { motion } from "framer-motion";

import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
  DialogFooter,
} from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Label } from "@/components/ui/label";
import { cn } from "@/lib/utils";
import {
  type CalendarEventPriority,
  type CalendarEventType,
  type CalendarScheduledEvent,
  type CreateEventPayload,
  type UpdateEventPayload,
  useCompleteEvent,
  useCreateEvent,
  useDeleteEvent,
  useUpdateEvent,
} from "@/api/queries/useCalendar";
import {
  EVENT_TYPES_ORDERED,
  EVENT_TYPE_DEFAULT_COLOR,
  EVENT_TYPE_ICON,
  EVENT_TYPE_LABEL,
  PRIORITY_LABEL,
  eventClasses,
} from "./eventStyles";
import { EntityLinker, type LinkedEntity } from "./EntityLinker";

// ── Local-iso ⇄ UTC-iso helpers ─────────────────────────────────────
// `<input type="datetime-local">` reads/writes "yyyy-MM-ddTHH:mm" in
// the user's local zone. We round-trip to/from UTC ISO so the backend
// (TIMESTAMPTZ) and downstream agenda math stay in lock-step.

function toLocalInputValue(iso: string | null | undefined): string {
  if (!iso) return "";
  const d = new Date(iso);
  if (isNaN(d.getTime())) return "";
  // Pad helper inline so the string is always 16 chars (yyyy-MM-ddTHH:mm).
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

function fromLocalInputValue(local: string): string {
  // `new Date("2026-05-05T15:00")` interprets the string as local time —
  // toISOString then yields the correct UTC equivalent. Empty in →
  // empty out so callers can decide whether to omit the field.
  if (!local) return "";
  const d = new Date(local);
  if (isNaN(d.getTime())) return "";
  return d.toISOString();
}

// ── Component ───────────────────────────────────────────────────────

export interface EventComposerInitial extends Partial<CreateEventPayload> {
  id?: string;
  status?: CalendarScheduledEvent["status"];
}

export interface EventComposerProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** When set, the modal opens in edit mode and shows Delete/Complete. */
  initialEvent?: EventComposerInitial | null;
  /** Defaults for the create flow (used when initialEvent is null). */
  defaults?: Partial<CreateEventPayload>;
  /** Called after a successful create / update / delete / complete. */
  onSaved?: (event: CalendarScheduledEvent | null) => void;
}

export function EventComposer({
  open,
  onOpenChange,
  initialEvent,
  defaults,
  onSaved,
}: EventComposerProps) {
  const isEdit = !!initialEvent?.id;
  const create = useCreateEvent();
  const update = useUpdateEvent();
  const remove = useDeleteEvent();
  const complete = useCompleteEvent();

  const [eventType, setEventType] = useState<CalendarEventType>(
    initialEvent?.event_type ?? defaults?.event_type ?? "interview",
  );
  const [title, setTitle] = useState(initialEvent?.title ?? defaults?.title ?? "");
  const [description, setDescription] = useState(initialEvent?.description ?? defaults?.description ?? "");
  const [startLocal, setStartLocal] = useState(
    toLocalInputValue(initialEvent?.start_at ?? defaults?.start_at ?? null),
  );
  const [endLocal, setEndLocal] = useState(
    toLocalInputValue(initialEvent?.end_at ?? defaults?.end_at ?? null),
  );
  const [allDay, setAllDay] = useState<boolean>(initialEvent?.all_day ?? defaults?.all_day ?? false);
  const [location, setLocation] = useState(initialEvent?.location ?? defaults?.location ?? "");
  const [videoLink, setVideoLink] = useState(initialEvent?.video_link ?? defaults?.video_link ?? "");
  const [priority, setPriority] = useState<CalendarEventPriority>(
    initialEvent?.priority ?? defaults?.priority ?? "normal",
  );
  const [reminderMinutes, setReminderMinutes] = useState<string>(
    initialEvent?.reminder_minutes != null
      ? String(initialEvent.reminder_minutes)
      : defaults?.reminder_minutes != null
        ? String(defaults.reminder_minutes)
        : "",
  );
  // Linked entity is the most powerful "internal connection" knob —
  // every event can resolve back to a job / contact / company so the
  // calendar feeds into the rest of the catalog instead of being a
  // floating todo list. We seed the linker from initialEvent so edit
  // mode shows the existing link.
  const [linked, setLinked] = useState<LinkedEntity | null>(() => {
    if (initialEvent?.job_id) {
      return {
        id: String(initialEvent.job_id),
        type: "job",
        label: "Linked job",
        deep_link: `/jobs/${initialEvent.job_id}`,
      };
    }
    if (initialEvent?.contact_id) {
      return {
        id: String(initialEvent.contact_id),
        type: "contact",
        label: "Linked contact",
        deep_link: `/contacts?id=${initialEvent.contact_id}`,
      };
    }
    if (initialEvent?.company_id) {
      return {
        id: String(initialEvent.company_id),
        type: "company",
        label: "Linked company",
        deep_link: `/companies/${initialEvent.company_id}`,
      };
    }
    if (defaults?.job_id) {
      return { id: String(defaults.job_id), type: "job", label: "Linked job" };
    }
    if (defaults?.contact_id) {
      return { id: String(defaults.contact_id), type: "contact", label: "Linked contact" };
    }
    if (defaults?.company_id) {
      return { id: String(defaults.company_id), type: "company", label: "Linked company" };
    }
    return null;
  });
  const [error, setError] = useState<string | null>(null);

  // Re-sync local state when the modal is reopened with new initial
  // values (e.g. user clicks a different event in the schedule).
  useEffect(() => {
    if (!open) return;
    setEventType(initialEvent?.event_type ?? defaults?.event_type ?? "interview");
    setTitle(initialEvent?.title ?? defaults?.title ?? "");
    setDescription(initialEvent?.description ?? defaults?.description ?? "");
    setStartLocal(toLocalInputValue(initialEvent?.start_at ?? defaults?.start_at ?? null));
    setEndLocal(toLocalInputValue(initialEvent?.end_at ?? defaults?.end_at ?? null));
    setAllDay(initialEvent?.all_day ?? defaults?.all_day ?? false);
    setLocation(initialEvent?.location ?? defaults?.location ?? "");
    setVideoLink(initialEvent?.video_link ?? defaults?.video_link ?? "");
    setPriority(initialEvent?.priority ?? defaults?.priority ?? "normal");
    setReminderMinutes(
      initialEvent?.reminder_minutes != null
        ? String(initialEvent.reminder_minutes)
        : defaults?.reminder_minutes != null
          ? String(defaults.reminder_minutes)
          : "",
    );
    // Re-derive the linked entity when reopening the modal with a new
    // initialEvent (e.g. user clicks a different event in the schedule).
    if (initialEvent?.job_id) {
      setLinked({ id: String(initialEvent.job_id), type: "job", label: "Linked job" });
    } else if (initialEvent?.contact_id) {
      setLinked({ id: String(initialEvent.contact_id), type: "contact", label: "Linked contact" });
    } else if (initialEvent?.company_id) {
      setLinked({ id: String(initialEvent.company_id), type: "company", label: "Linked company" });
    } else if (defaults?.job_id) {
      setLinked({ id: String(defaults.job_id), type: "job", label: "Linked job" });
    } else if (defaults?.contact_id) {
      setLinked({ id: String(defaults.contact_id), type: "contact", label: "Linked contact" });
    } else if (defaults?.company_id) {
      setLinked({ id: String(defaults.company_id), type: "company", label: "Linked company" });
    } else {
      setLinked(null);
    }
    setError(null);
  }, [open, initialEvent, defaults]);

  const cls = useMemo(() => eventClasses(EVENT_TYPE_DEFAULT_COLOR[eventType]), [eventType]);
  const TypeIcon = EVENT_TYPE_ICON[eventType];
  const busy = create.isPending || update.isPending || remove.isPending || complete.isPending;

  function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    if (!title.trim()) {
      setError("Title is required.");
      return;
    }
    if (!startLocal) {
      setError("Start time is required.");
      return;
    }
    if (endLocal && new Date(endLocal) < new Date(startLocal)) {
      setError("End time must be on/after the start time.");
      return;
    }

    const reminderNum = reminderMinutes.trim() ? Number(reminderMinutes) : undefined;
    if (reminderNum != null && (Number.isNaN(reminderNum) || reminderNum < 0)) {
      setError("Reminder must be a positive number of minutes.");
      return;
    }

    // Derive entity FKs from the EntityLinker selection. If the user
    // unlinks (linked === null) we explicitly clear the FKs so a PATCH
    // unsets them server-side rather than silently keeping the old link.
    const job_id = linked?.type === "job" ? linked.id : null;
    const contact_id = linked?.type === "contact" ? linked.id : null;
    const company_id = linked?.type === "company" ? linked.id : null;
    // application_id is a separate axis (not exposed in the linker yet) —
    // pass through whatever the parent provided.
    const application_id = defaults?.application_id ?? initialEvent?.application_id ?? null;

    const payload: CreateEventPayload = {
      event_type: eventType,
      title: title.trim(),
      description: description.trim() || undefined,
      start_at: fromLocalInputValue(startLocal),
      end_at: endLocal ? fromLocalInputValue(endLocal) : undefined,
      all_day: allDay,
      timezone: Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC",
      location: location.trim() || undefined,
      video_link: videoLink.trim() || undefined,
      priority,
      reminder_minutes: reminderNum,
      job_id: job_id ?? undefined,
      contact_id: contact_id ?? undefined,
      application_id: application_id ?? undefined,
      company_id: company_id ?? undefined,
      source: defaults?.source ?? "manual",
      meta: defaults?.meta ?? initialEvent?.meta ?? {},
    };

    if (isEdit && initialEvent?.id) {
      update.mutate(
        { id: initialEvent.id, ...(payload as UpdateEventPayload) },
        {
          onSuccess: (saved) => {
            onSaved?.(saved);
            onOpenChange(false);
          },
          onError: (err) => setError((err as Error).message ?? "Failed to update event."),
        },
      );
    } else {
      create.mutate(payload, {
        onSuccess: (saved) => {
          onSaved?.(saved);
          onOpenChange(false);
        },
        onError: (err) => setError((err as Error).message ?? "Failed to create event."),
      });
    }
  }

  function handleDelete() {
    if (!isEdit || !initialEvent?.id) return;
    if (!window.confirm("Delete this event? This can't be undone.")) return;
    remove.mutate(initialEvent.id, {
      onSuccess: () => {
        onSaved?.(null);
        onOpenChange(false);
      },
      onError: (err) => setError((err as Error).message ?? "Failed to delete event."),
    });
  }

  function handleComplete() {
    if (!isEdit || !initialEvent?.id) return;
    complete.mutate(initialEvent.id, {
      onSuccess: () => {
        onSaved?.(null);
        onOpenChange(false);
      },
      onError: (err) => setError((err as Error).message ?? "Failed to mark complete."),
    });
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-[560px] p-0 overflow-hidden">
        <form onSubmit={handleSubmit}>
          <DialogHeader className={cn("px-6 pt-5 pb-4 border-b border-border/30", cls.bg)}>
            <div className="flex items-center gap-3">
              <div className={cn("h-10 w-10 rounded-xl flex items-center justify-center ring-1", cls.bg, cls.ring)}>
                <TypeIcon className={cn("h-5 w-5", cls.text)} />
              </div>
              <div className="min-w-0">
                <DialogTitle className="text-lg font-semibold tracking-tight">
                  {isEdit ? "Edit event" : "New event"}
                </DialogTitle>
                <DialogDescription className="text-xs text-muted-foreground">
                  {EVENT_TYPE_LABEL[eventType]} · {priority} priority
                </DialogDescription>
              </div>
            </div>
          </DialogHeader>

          <div className="px-6 pt-4 pb-2 space-y-4 max-h-[68vh] overflow-y-auto">
            {/* Type chips */}
            <div>
              <Label className="text-[11px] uppercase tracking-wider text-muted-foreground mb-1.5 block">
                Type
              </Label>
              <div className="grid grid-cols-3 gap-1.5">
                {EVENT_TYPES_ORDERED.map((t) => {
                  const tcls = eventClasses(EVENT_TYPE_DEFAULT_COLOR[t]);
                  const TIcon = EVENT_TYPE_ICON[t];
                  const active = t === eventType;
                  return (
                    <button
                      key={t}
                      type="button"
                      onClick={() => setEventType(t)}
                      className={cn(
                        "flex items-center gap-1.5 rounded-lg border px-2 py-1.5 text-xs transition-all",
                        active
                          ? cn(tcls.bg, tcls.border, tcls.text, "ring-1", tcls.ring)
                          : "border-border/30 text-muted-foreground hover:text-foreground hover:border-border/50",
                      )}
                    >
                      <TIcon className="h-3.5 w-3.5" />
                      <span className="truncate">{EVENT_TYPE_LABEL[t]}</span>
                    </button>
                  );
                })}
              </div>
            </div>

            {/* Title */}
            <div>
              <Label htmlFor="composer-title" className="text-[11px] uppercase tracking-wider text-muted-foreground mb-1.5 block">
                Title
              </Label>
              <Input
                id="composer-title"
                value={title}
                onChange={(e) => setTitle(e.target.value)}
                placeholder={`${EVENT_TYPE_LABEL[eventType]} — short summary`}
                className="h-9"
                autoFocus
              />
            </div>

            {/* Times */}
            <div className="grid grid-cols-2 gap-3">
              <div>
                <Label htmlFor="composer-start" className="text-[11px] uppercase tracking-wider text-muted-foreground mb-1.5 block">
                  Start
                </Label>
                <Input
                  id="composer-start"
                  type="datetime-local"
                  value={startLocal}
                  onChange={(e) => setStartLocal(e.target.value)}
                  className="h-9 tabular-nums"
                />
              </div>
              <div>
                <Label htmlFor="composer-end" className="text-[11px] uppercase tracking-wider text-muted-foreground mb-1.5 block">
                  End <span className="lowercase text-muted-foreground/60">(optional)</span>
                </Label>
                <Input
                  id="composer-end"
                  type="datetime-local"
                  value={endLocal}
                  onChange={(e) => setEndLocal(e.target.value)}
                  className="h-9 tabular-nums"
                  min={startLocal || undefined}
                />
              </div>
            </div>

            {/* All-day */}
            <label className="flex items-center gap-2 text-xs text-muted-foreground/80 cursor-pointer">
              <input
                type="checkbox"
                checked={allDay}
                onChange={(e) => setAllDay(e.target.checked)}
                className="rounded border-border/50 bg-card/50 text-primary focus:ring-primary/40"
              />
              All-day event (full block, no specific hour)
            </label>

            {/* Location + video link */}
            <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
              <div>
                <Label htmlFor="composer-location" className="text-[11px] uppercase tracking-wider text-muted-foreground mb-1.5 block">
                  <MapPin className="h-3 w-3 inline mr-1" /> Location
                </Label>
                <Input
                  id="composer-location"
                  value={location}
                  onChange={(e) => setLocation(e.target.value)}
                  placeholder="Office, Zoom, etc."
                  className="h-9"
                />
              </div>
              <div>
                <Label htmlFor="composer-video" className="text-[11px] uppercase tracking-wider text-muted-foreground mb-1.5 block">
                  <Link2 className="h-3 w-3 inline mr-1" /> Video link
                </Label>
                <Input
                  id="composer-video"
                  value={videoLink}
                  onChange={(e) => setVideoLink(e.target.value)}
                  placeholder="https://..."
                  className="h-9"
                />
              </div>
            </div>

            {/* Priority + reminder */}
            <div className="grid grid-cols-2 gap-3">
              <div>
                <Label className="text-[11px] uppercase tracking-wider text-muted-foreground mb-1.5 block">
                  Priority
                </Label>
                <div className="flex gap-1">
                  {(["low", "normal", "high", "critical"] as const).map((p) => (
                    <button
                      key={p}
                      type="button"
                      onClick={() => setPriority(p)}
                      className={cn(
                        "flex-1 rounded-lg border px-2 py-1.5 text-[11px] capitalize transition-all",
                        priority === p
                          ? p === "critical"
                            ? "border-red-500/40 bg-red-500/10 text-red-300 ring-1 ring-red-500/30"
                            : p === "high"
                              ? "border-amber-500/40 bg-amber-500/10 text-amber-300 ring-1 ring-amber-500/30"
                              : p === "normal"
                                ? "border-blue-500/40 bg-blue-500/10 text-blue-300 ring-1 ring-blue-500/30"
                                : "border-slate-500/40 bg-slate-500/10 text-slate-300 ring-1 ring-slate-500/30"
                          : "border-border/30 text-muted-foreground hover:text-foreground",
                      )}
                    >
                      {PRIORITY_LABEL[p]}
                    </button>
                  ))}
                </div>
              </div>
              <div>
                <Label htmlFor="composer-reminder" className="text-[11px] uppercase tracking-wider text-muted-foreground mb-1.5 block">
                  <Bell className="h-3 w-3 inline mr-1" /> Reminder (min before)
                </Label>
                <Input
                  id="composer-reminder"
                  type="number"
                  min={0}
                  step={5}
                  placeholder="15"
                  value={reminderMinutes}
                  onChange={(e) => setReminderMinutes(e.target.value)}
                  className="h-9 tabular-nums"
                />
              </div>
            </div>

            {/* Linked entity */}
            <div>
              <Label className="text-[11px] uppercase tracking-wider text-muted-foreground mb-1.5 block">
                Linked to <span className="lowercase text-muted-foreground/60">(optional — opens deep-link from agenda)</span>
              </Label>
              <EntityLinker value={linked} onChange={setLinked} />
            </div>

            {/* Description */}
            <div>
              <Label htmlFor="composer-desc" className="text-[11px] uppercase tracking-wider text-muted-foreground mb-1.5 block">
                <FileText className="h-3 w-3 inline mr-1" /> Notes
              </Label>
              <Textarea
                id="composer-desc"
                value={description}
                onChange={(e) => setDescription(e.target.value)}
                rows={3}
                placeholder="Agenda, prep notes, recruiter context..."
                className="resize-none"
              />
            </div>

            {error && (
              <motion.div
                initial={{ opacity: 0, y: -4 }}
                animate={{ opacity: 1, y: 0 }}
                className="flex items-center gap-2 rounded-lg border border-rose-500/30 bg-rose-500/10 px-3 py-2 text-xs text-rose-300"
              >
                <AlertTriangle className="h-3.5 w-3.5 shrink-0" />
                <span>{error}</span>
              </motion.div>
            )}
          </div>

          <DialogFooter className="px-6 py-4 border-t border-border/30 bg-card/40 gap-2 flex-row sm:justify-between">
            <div className="flex items-center gap-2">
              {isEdit && (
                <>
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    onClick={handleDelete}
                    disabled={busy}
                    className="text-rose-300 border-rose-500/30 hover:bg-rose-500/10 hover:text-rose-200 hover:border-rose-500/50"
                  >
                    <Trash2 className="h-3.5 w-3.5 mr-1.5" />
                    Delete
                  </Button>
                  {initialEvent?.status !== "completed" && (
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      onClick={handleComplete}
                      disabled={busy}
                      className="text-emerald-300 border-emerald-500/30 hover:bg-emerald-500/10"
                    >
                      <Check className="h-3.5 w-3.5 mr-1.5" />
                      Complete
                    </Button>
                  )}
                </>
              )}
            </div>
            <div className="flex items-center gap-2">
              <Button
                type="button"
                variant="ghost"
                onClick={() => onOpenChange(false)}
                disabled={busy}
                size="sm"
              >
                Cancel
              </Button>
              <Button type="submit" disabled={busy} size="sm">
                {busy ? <Loader2 className="h-3.5 w-3.5 mr-1.5 animate-spin" /> : <CalendarIcon className="h-3.5 w-3.5 mr-1.5" />}
                {isEdit ? "Save changes" : "Create event"}
              </Button>
            </div>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
