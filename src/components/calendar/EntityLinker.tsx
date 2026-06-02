/**
 * EntityLinker — searchable combobox that lets the user attach a job /
 * contact / company to a calendar event. Three-tab UI; debounced
 * search hits the new /calendar/link-search endpoint.
 *
 * The selected entity is rendered as a chip with a clear button. The
 * parent owns the IDs (job_id / contact_id / company_id) and label so
 * the EventComposer can ship those straight into the create payload.
 */
import { useEffect, useMemo, useState } from "react";
import { Briefcase, Building2, Loader2, Search, User, X } from "lucide-react";

import { cn } from "@/lib/utils";
import { Input } from "@/components/ui/input";
import { type LinkSearchResult, useLinkSearch } from "@/api/queries/useCalendar";

export interface LinkedEntity {
  id: string;
  type: "job" | "contact" | "company";
  label: string;
  sub?: string;
  deep_link?: string;
}

export interface EntityLinkerProps {
  value: LinkedEntity | null;
  onChange: (next: LinkedEntity | null) => void;
}

const TYPE_META: Record<
  "job" | "contact" | "company",
  { label: string; icon: typeof Briefcase; tone: string }
> = {
  job: { label: "Job", icon: Briefcase, tone: "text-blue-400" },
  contact: { label: "Contact", icon: User, tone: "text-emerald-400" },
  company: { label: "Company", icon: Building2, tone: "text-violet-400" },
};

export function EntityLinker({ value, onChange }: EntityLinkerProps) {
  const [activeType, setActiveType] = useState<"job" | "contact" | "company">(
    value?.type ?? "job",
  );
  const [query, setQuery] = useState("");
  const [open, setOpen] = useState(false);
  // Debounce the query so we don't spam /link-search on every keystroke.
  const [debouncedQuery, setDebouncedQuery] = useState(query);
  useEffect(() => {
    const t = setTimeout(() => setDebouncedQuery(query.trim()), 220);
    return () => clearTimeout(t);
  }, [query]);

  // Fire the query whenever the dropdown is open AND we have a non-empty
  // type tab selected. Empty query returns the top results (best-rated
  // jobs / contacts / largest companies) — useful as a defaulted picker.
  const { data, isFetching } = useLinkSearch({
    type: activeType,
    q: debouncedQuery,
    enabled: open,
  });

  const results = useMemo(() => data?.results ?? [], [data]);

  if (value) {
    const Meta = TYPE_META[value.type];
    const Icon = Meta.icon;
    return (
      <div className="rounded-lg border border-border/40 bg-card/40 p-2.5 flex items-center gap-2.5">
        <span className={cn("h-7 w-7 rounded-md flex items-center justify-center bg-card/60", Meta.tone)}>
          <Icon className="h-3.5 w-3.5" />
        </span>
        <div className="min-w-0 flex-1">
          <p className="text-xs font-semibold text-foreground truncate">{value.label}</p>
          {value.sub && (
            <p className="text-[10px] text-muted-foreground/70 truncate">{value.sub}</p>
          )}
        </div>
        <span className="text-[10px] uppercase tracking-wider text-muted-foreground/60 shrink-0">
          {Meta.label}
        </span>
        <button
          type="button"
          onClick={() => onChange(null)}
          className="p-1 rounded hover:bg-muted/30 text-muted-foreground/70 hover:text-foreground"
          title="Unlink"
        >
          <X className="h-3 w-3" />
        </button>
      </div>
    );
  }

  return (
    <div className="space-y-1.5">
      <div className="flex items-center gap-1">
        {(["job", "contact", "company"] as const).map((t) => {
          const M = TYPE_META[t];
          const Icon = M.icon;
          const active = activeType === t;
          return (
            <button
              key={t}
              type="button"
              onClick={() => { setActiveType(t); setOpen(true); }}
              className={cn(
                "flex items-center gap-1 rounded-md px-2 py-1 text-[11px] transition-colors",
                active
                  ? "bg-card/60 text-foreground border border-border/50"
                  : "text-muted-foreground hover:text-foreground hover:bg-muted/15 border border-transparent",
              )}
            >
              <Icon className={cn("h-3 w-3", active && M.tone)} />
              {M.label}
            </button>
          );
        })}
      </div>
      <div className="relative">
        <Search className="absolute left-2.5 top-1/2 -translate-y-1/2 h-3.5 w-3.5 text-muted-foreground/55" />
        <Input
          value={query}
          onChange={(e) => { setQuery(e.target.value); setOpen(true); }}
          onFocus={() => setOpen(true)}
          onBlur={() => setTimeout(() => setOpen(false), 150)}
          placeholder={`Search ${TYPE_META[activeType].label.toLowerCase()}s by name, role, company...`}
          className="pl-8 h-8 text-xs"
        />
        {isFetching && (
          <Loader2 className="absolute right-2.5 top-1/2 -translate-y-1/2 h-3.5 w-3.5 text-muted-foreground/55 animate-spin" />
        )}
      </div>
      {open && (
        <div className="rounded-lg border border-border/40 bg-card/95 backdrop-blur-sm shadow-xl shadow-black/20 max-h-[260px] overflow-y-auto">
          {!isFetching && results.length === 0 && (
            <p className="p-3 text-[11px] text-muted-foreground/65 italic">
              {debouncedQuery
                ? `No ${TYPE_META[activeType].label.toLowerCase()}s match "${debouncedQuery}".`
                : `Type to search ${TYPE_META[activeType].label.toLowerCase()}s.`}
            </p>
          )}
          {results.map((r: LinkSearchResult) => {
            const M = TYPE_META[r.type];
            const Icon = M.icon;
            return (
              <button
                key={r.id}
                type="button"
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => {
                  onChange({
                    id: r.id,
                    type: r.type,
                    label: r.label,
                    sub: r.sub,
                    deep_link: r.deep_link,
                  });
                  setOpen(false);
                  setQuery("");
                }}
                className="w-full text-left px-3 py-2 flex items-start gap-2.5 hover:bg-muted/25 border-b border-border/15 last:border-0 transition-colors"
              >
                <span className={cn("h-7 w-7 rounded-md flex items-center justify-center bg-card/40 shrink-0", M.tone)}>
                  <Icon className="h-3.5 w-3.5" />
                </span>
                <div className="min-w-0 flex-1">
                  <p className="text-xs font-medium text-foreground truncate">{r.label}</p>
                  {r.sub && <p className="text-[10px] text-muted-foreground/70 truncate">{r.sub}</p>}
                </div>
                {typeof r.score === "number" && r.score > 0 && (
                  <span className="text-[9px] tabular-nums text-emerald-400 shrink-0 mt-0.5">
                    {Math.round(r.score * 100)}%
                  </span>
                )}
              </button>
            );
          })}
        </div>
      )}
    </div>
  );
}
