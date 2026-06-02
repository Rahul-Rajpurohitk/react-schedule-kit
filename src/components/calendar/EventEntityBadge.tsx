/**
 * EventEntityBadge — clickable chip that surfaces the linked job /
 * contact / company on a calendar event row. Single source of truth so
 * agenda / today / suggestions / schedule all render the same chip.
 */
import { Briefcase, Building2, ExternalLink, User } from "lucide-react";
import { Link } from "react-router-dom";

import { cn } from "@/lib/utils";

const ICONS = {
  job: Briefcase,
  contact: User,
  company: Building2,
} as const;

const TONES = {
  job: "border-blue-500/30 bg-blue-500/10 text-blue-300 hover:bg-blue-500/15",
  contact: "border-emerald-500/30 bg-emerald-500/10 text-emerald-300 hover:bg-emerald-500/15",
  company: "border-violet-500/30 bg-violet-500/10 text-violet-300 hover:bg-violet-500/15",
} as const;

export function EventEntityBadge({
  entityType,
  entityLabel,
  entityLink,
  variant = "row",
  onClick,
}: {
  entityType?: string | null;
  entityLabel?: string | null;
  entityLink?: string | null;
  /** "row" (full label) vs "compact" (icon + truncated label, smaller). */
  variant?: "row" | "compact";
  /** Optional click handler — wrap in Link when entityLink is set. */
  onClick?: (e: React.MouseEvent) => void;
}) {
  if (!entityType || !entityLabel) return null;
  if (entityType !== "job" && entityType !== "contact" && entityType !== "company") return null;

  const Icon = ICONS[entityType];
  const tone = TONES[entityType];
  const compact = variant === "compact";

  const body = (
    <>
      <Icon className={cn(compact ? "h-2.5 w-2.5" : "h-3 w-3", "shrink-0")} />
      <span className={cn("truncate", compact ? "text-[10px]" : "text-[11px]")}>
        {entityLabel}
      </span>
      {!compact && entityLink && <ExternalLink className="h-2.5 w-2.5 opacity-60 shrink-0" />}
    </>
  );

  const cls = cn(
    "inline-flex items-center gap-1 rounded border transition-colors max-w-full",
    compact ? "px-1.5 py-0.5" : "px-2 py-0.5",
    tone,
  );

  if (entityLink) {
    return (
      <Link
        to={entityLink}
        onClick={(e) => {
          e.stopPropagation();
          onClick?.(e);
        }}
        className={cls}
        title={`${entityType}: ${entityLabel}`}
      >
        {body}
      </Link>
    );
  }
  return (
    <span className={cls} title={`${entityType}: ${entityLabel}`}>
      {body}
    </span>
  );
}
