/**
 * SuggestionsDrawer — auto-derived calendar suggestions (follow-ups,
 * interview prep, stale-application nudges) surfaced from outreach +
 * applicator state. One-click "Schedule it" opens the EventComposer
 * pre-filled with the suggestion's payload.
 */
import { format, parseISO } from "date-fns";
import { Loader2, Sparkles, Wand2 } from "lucide-react";

import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import {
  type CalendarSuggestion,
  useAutoSuggestions,
} from "@/api/queries/useCalendar";
import { EVENT_TYPE_DEFAULT_COLOR, EVENT_TYPE_ICON, EVENT_TYPE_LABEL, eventClasses } from "./eventStyles";
import { EventEntityBadge } from "./EventEntityBadge";

export interface SuggestionsDrawerProps {
  /** Render as a stacked panel (true) vs a horizontal scrolling rail (false). */
  stacked?: boolean;
  onAccept: (suggestion: CalendarSuggestion) => void;
}

export function SuggestionsDrawer({ stacked = true, onAccept }: SuggestionsDrawerProps) {
  const { data, isLoading } = useAutoSuggestions();

  if (isLoading) {
    return (
      <div className="rounded-2xl border border-border/30 bg-card/40 p-4 flex items-center gap-2 text-xs text-muted-foreground/60">
        <Loader2 className="h-3.5 w-3.5 animate-spin" /> Looking for follow-ups...
      </div>
    );
  }

  const suggestions = data?.suggestions ?? [];
  if (suggestions.length === 0) {
    return (
      <div className="rounded-2xl border border-emerald-500/20 bg-emerald-500/[0.04] p-4 flex items-start gap-2.5">
        <Sparkles className="h-4 w-4 text-emerald-400 mt-0.5 shrink-0" />
        <div className="min-w-0">
          <p className="text-xs font-semibold text-emerald-300">You're caught up</p>
          <p className="text-[11px] text-muted-foreground/80 mt-0.5 leading-relaxed">
            No quiet outreach, no stale applications, no interviews missing prep. Suggestions appear here as the pipeline runs.
          </p>
        </div>
      </div>
    );
  }

  const containerCls = stacked
    ? "space-y-2"
    : "flex gap-2 overflow-x-auto pb-1 -mx-1 px-1";

  return (
    <div className="rounded-2xl border border-border/30 bg-card/40 p-3">
      <div className="flex items-center gap-2 mb-2">
        <Wand2 className="h-3.5 w-3.5 text-primary" />
        <h3 className="text-xs font-semibold text-foreground">Auto-suggestions</h3>
        <span className="text-[10px] text-muted-foreground/55 tabular-nums">
          {suggestions.length} pending
        </span>
      </div>
      <div className={containerCls}>
        {suggestions.map((s, i) => (
          <SuggestionCard key={i} suggestion={s} onAccept={() => onAccept(s)} stacked={stacked} />
        ))}
      </div>
    </div>
  );
}

function SuggestionCard({
  suggestion, onAccept, stacked,
}: {
  suggestion: CalendarSuggestion;
  onAccept: () => void;
  stacked: boolean;
}) {
  const cls = eventClasses(EVENT_TYPE_DEFAULT_COLOR[suggestion.event_type] ?? "slate");
  const Icon = EVENT_TYPE_ICON[suggestion.event_type];
  const start = parseISO(suggestion.suggested_start);

  return (
    <div
      className={cn(
        "rounded-xl border p-3 space-y-2",
        cls.bg, cls.border,
        stacked ? "" : "min-w-[280px]",
      )}
    >
      <div className="flex items-center gap-2">
        <span className={cn("inline-flex items-center gap-1 rounded-md border px-1.5 py-0.5 text-[10px] font-medium", cls.bg, cls.border, cls.text)}>
          <Icon className="h-2.5 w-2.5" />
          {EVENT_TYPE_LABEL[suggestion.event_type]}
        </span>
        <span className="text-[10px] text-muted-foreground/60 tabular-nums">
          {format(start, "EEE MMM d · h:mm a")}
        </span>
      </div>
      <p className="text-sm font-medium text-foreground line-clamp-1">{suggestion.title}</p>
      <p className="text-[11px] text-muted-foreground/85 leading-relaxed line-clamp-2">{suggestion.rationale}</p>
      {suggestion.entity_type && suggestion.entity_label && (
        <EventEntityBadge
          entityType={suggestion.entity_type}
          entityLabel={suggestion.entity_label}
          entityLink={suggestion.entity_link}
        />
      )}
      <div className="flex justify-end pt-0.5">
        <Button size="sm" variant="outline" className="h-7 text-[11px]" onClick={onAccept}>
          Schedule it
        </Button>
      </div>
    </div>
  );
}
