/**
 * CalendarPage — atomic activity map of every system feature, all month, one screen.
 *
 * Layout:
 *   ┌─ Hero: month nav + 4 KPI tiles + 7 domain pulse pills
 *   ├─ Feature Stream: hierarchical domain → feature rows with week sparklines
 *   │                  (each row shows trend across 4-6 weeks of the month)
 *   ├─ Month Grid: 7-col day cells with rainbow stripe (domain proportions),
 *   │              top 2 events as iconized chips, point badge, heatmap fill
 *   └─ Side Panel: selected day → events grouped by domain → feature → list,
 *                  each event deep-links into its source screen
 *
 * Backed by:
 *   GET /calendar/features        → taxonomy (7 domains, 22 features)
 *   GET /calendar/month-stats     → per-day + per-feature + week sparklines
 *   GET /calendar/day             → per-day full event list with weights
 */
import { useState, useMemo, useEffect } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { motion, AnimatePresence } from "framer-motion";
import {
  format, startOfMonth, endOfMonth, startOfWeek, endOfWeek,
  eachDayOfInterval, isSameMonth, isToday, addMonths, subMonths,
  parseISO, isSameDay,
} from "date-fns";
import {
  ChevronLeft, ChevronRight, Calendar as CalendarIcon,
  Compass, Target, Send, Mail, Users, Workflow, Settings,
  Briefcase, Linkedin, MessageSquare, ShieldCheck, Sparkles,
  Flag, CheckCircle2, XCircle, ShieldAlert, MessageCircle,
  TrendingUp, PenTool, Search, UserPlus, RefreshCw, Layers, Radar,
  AlertTriangle, Activity, Flame, X, Clock, ChevronDown, ChevronUp,
  ExternalLink, Zap, TrendingDown, Minus, Search as SearchIcon,
} from "lucide-react";
import {
  useMonthStats, useDayDetail, useCalendarFeatures, useStreak, useMonthCompare,
  type MonthDayCell, type CalendarDomain, type CalendarFeature, type DayDetailEvent,
  type CalendarScheduledEvent, type CalendarSuggestion,
  calendarIcsExportUrl,
} from "@/api/queries/useCalendar";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Input } from "@/components/ui/input";
import { cn } from "@/lib/utils";
import { EventComposer, type EventComposerInitial } from "@/components/calendar/EventComposer";
import { ScheduleView, type ScheduleMode } from "@/components/calendar/ScheduleView";
import { AgendaView } from "@/components/calendar/AgendaView";
import { TodayPanel } from "@/components/calendar/TodayPanel";
import { SuggestionsDrawer } from "@/components/calendar/SuggestionsDrawer";
import { Plus, Download, BarChart3, CalendarRange, ListTodo } from "lucide-react";

// ── Icon registry ────────────────────────────────────────────────────

const ICON_MAP: Record<string, typeof Send> = {
  Compass, Target, Send, Mail, Users, Workflow, Settings,
  Briefcase, Linkedin, MessageSquare, ShieldCheck, Sparkles,
  Flag, CheckCircle2, XCircle, ShieldAlert, MessageCircle,
  TrendingUp, PenTool, Search, UserPlus, RefreshCw, Layers, Radar,
  AlertTriangle, Activity,
};

function iconFor(name: string): typeof Send {
  return ICON_MAP[name] ?? Send;
}

// ── Color resolver (tailwind base name → class set) ──────────────────

interface ColorClasses {
  text: string;
  bg: string;
  border: string;
  bgSolid: string;     // for stripe fills
  ring: string;
}

function colorClasses(name: string): ColorClasses {
  const c = name || "slate";
  return {
    text:    `text-${c}-400`,
    bg:      `bg-${c}-500/10`,
    border:  `border-${c}-500/30`,
    bgSolid: `bg-${c}-400`,
    ring:    `ring-${c}-500/40`,
  };
}

// ── Heatmap intensity (log scale so spikes don't crush the rest) ─────

function intensityFor(score: number, peak: number): number {
  if (!peak || score <= 0) return 0;
  return Math.min(1, Math.log(score + 1) / Math.log(peak + 1));
}

// ── KPI tile ─────────────────────────────────────────────────────────

function StatTile({
  icon: Icon, label, value, suffix, accent = "primary",
}: {
  icon: typeof Send;
  label: string;
  value: string | number;
  suffix?: string;
  accent?: "primary" | "emerald" | "amber" | "violet";
}) {
  const ringMap = {
    primary: "bg-primary/5 ring-primary/20 text-primary",
    emerald: "bg-emerald-500/5 ring-emerald-500/20 text-emerald-400",
    amber:   "bg-amber-500/5 ring-amber-500/20 text-amber-400",
    violet:  "bg-violet-500/5 ring-violet-500/20 text-violet-400",
  } as const;
  return (
    <div className="rounded-xl border border-border/30 bg-card/40 p-3 flex items-center gap-3">
      <div className={cn("h-9 w-9 rounded-lg flex items-center justify-center ring-1", ringMap[accent])}>
        <Icon className="h-4 w-4" />
      </div>
      <div className="min-w-0">
        <div className="flex items-baseline gap-1">
          <span className="text-lg font-semibold text-foreground tabular-nums">{value}</span>
          {suffix && <span className="text-[10px] text-muted-foreground/60">{suffix}</span>}
        </div>
        <p className="text-[10px] uppercase tracking-wider text-muted-foreground/60 mt-0.5">{label}</p>
      </div>
    </div>
  );
}

// ── Sparkline component (1-row svg, normalized to peak) ──────────────

function Sparkline({ data, color, width = 80, height = 18 }: {
  data: number[]; color: string; width?: number; height?: number;
}) {
  if (data.length === 0) return null;
  const peak = Math.max(...data, 1);
  const stepX = width / Math.max(data.length - 1, 1);
  const points = data.map((v, i) => {
    const x = i * stepX;
    const y = height - (v / peak) * (height - 2) - 1;
    return `${x.toFixed(1)},${y.toFixed(1)}`;
  }).join(" ");
  return (
    <svg width={width} height={height} className="overflow-visible">
      <polyline
        fill="none"
        stroke={`hsl(var(--${color}-400, 200 80% 60%))`}
        strokeWidth="1.5"
        strokeLinejoin="round"
        strokeLinecap="round"
        points={points}
      />
      {data.map((v, i) => {
        const x = i * stepX;
        const y = height - (v / peak) * (height - 2) - 1;
        return <circle key={i} cx={x} cy={y} r="1.5" fill={`hsl(var(--${color}-400))`} />;
      })}
    </svg>
  );
}

// ── Domain pulse pill (in hero) ──────────────────────────────────────

function DomainPulse({
  domain, total, score, active, onClick,
}: {
  domain: CalendarDomain;
  total: number;
  score: number;
  active: boolean;
  onClick: () => void;
}) {
  const Icon = iconFor(domain.icon);
  const cls = colorClasses(domain.accent);
  return (
    <button
      onClick={onClick}
      className={cn(
        "flex items-center gap-2 rounded-lg border px-2.5 py-1.5 text-xs font-medium transition-all",
        active
          ? cn(cls.border, cls.bg, cls.text, "ring-1", cls.ring)
          : "border-border/30 text-muted-foreground hover:text-foreground hover:border-border/50",
      )}
      title={`${domain.label} — ${score} pts · ${total} events`}
    >
      <Icon className="h-3.5 w-3.5 shrink-0" />
      <span>{domain.label}</span>
      {total > 0 && (
        <Badge variant="secondary" className={cn(
          "h-4 px-1.5 text-[10px] font-bold border-0 tabular-nums",
          active ? cn(cls.bg, cls.text) : "bg-muted/40 text-muted-foreground",
        )}>
          {total}
        </Badge>
      )}
    </button>
  );
}

// ── Feature stream row (hierarchical) ────────────────────────────────

function FeatureStreamRow({
  feature, weekly, total, score, delta, isFiltered, onFilter,
}: {
  feature: CalendarFeature;
  weekly: number[];
  total: number;
  score: number;
  delta?: { delta_abs: number; delta_pct: number | null };
  isFiltered: boolean;
  onFilter: () => void;
}) {
  const Icon = iconFor(feature.icon);
  const cls = colorClasses(feature.color);

  // Delta presentation. None when prev was zero (brand-new activity).
  const renderDelta = () => {
    if (!delta) return null;
    if (delta.delta_abs === 0) {
      return (
        <span className="inline-flex items-center gap-0.5 text-[9px] text-muted-foreground/50 tabular-nums">
          <Minus className="h-2 w-2" /> 0
        </span>
      );
    }
    const positive = delta.delta_abs > 0;
    const Arrow = positive ? TrendingUp : TrendingDown;
    const color = positive ? "text-emerald-400" : "text-rose-400";
    const label = delta.delta_pct == null
      ? (positive ? "new" : `${delta.delta_abs}`)
      : `${positive ? "+" : ""}${delta.delta_pct}%`;
    // Backend sends current + previous + delta_abs; show both sides
    // in the tooltip so the user sees the absolute change, not just a %.
    const prevScore = score - delta.delta_abs;
    const signedAbs = `${delta.delta_abs > 0 ? "+" : ""}${delta.delta_abs}`;
    return (
      <span
        className={cn("inline-flex items-center gap-0.5 text-[9px] tabular-nums", color)}
        title={`This month ${score} pts · last month ${prevScore} pts · change ${signedAbs}`}
      >
        <Arrow className="h-2 w-2" /> {label}
      </span>
    );
  };

  return (
    <div
      className={cn(
        "group grid grid-cols-[140px_1fr_auto_auto_auto_auto] items-center gap-3 rounded-lg px-2.5 py-1.5 transition-all",
        isFiltered ? cn(cls.bg, cls.border, "border ring-1", cls.ring) : "hover:bg-muted/20 border border-transparent",
      )}
    >
      <button onClick={onFilter} className="flex items-center gap-1.5 min-w-0 text-left">
        <Icon className={cn("h-3.5 w-3.5 shrink-0", cls.text)} />
        <span className="text-xs font-medium text-foreground truncate">{feature.label}</span>
      </button>
      <div className="flex items-center">
        <Sparkline data={weekly} color={feature.color} width={140} height={20} />
      </div>
      <span className="text-[10px] text-muted-foreground/60 tabular-nums w-12 text-right">
        {total} ev
      </span>
      <Badge variant="outline" className={cn("h-5 px-1.5 text-[10px] font-bold tabular-nums", cls.bg, cls.text, "border-0")}>
        {score}
      </Badge>
      <div className="w-14 text-right">{renderDelta()}</div>
      <Link
        to={feature.deep_link}
        className="opacity-0 group-hover:opacity-100 text-muted-foreground/60 hover:text-primary transition-all"
        title={`Open ${feature.label} screen`}
      >
        <ExternalLink className="h-3 w-3" />
      </Link>
    </div>
  );
}

// ── Day cell with domain rainbow stripe ──────────────────────────────

function DayCell({
  date, monthAnchor, cell, intensity, selected, onSelect, filterDomain, filterFeature, searchQuery, domains, features,
}: {
  date: Date;
  monthAnchor: Date;
  cell: MonthDayCell | undefined;
  intensity: number;
  selected: boolean;
  onSelect: (d: Date) => void;
  filterDomain: string | null;
  filterFeature: string | null;
  searchQuery: string;
  domains: CalendarDomain[];
  features: CalendarFeature[];
}) {
  const inMonth = isSameMonth(date, monthAnchor);
  const today = isToday(date);
  const dayNum = date.getDate();

  // Filtered top events
  const filteredEvents = useMemo(() => {
    if (!cell) return [];
    let evs = cell.top_events;
    if (filterDomain) evs = evs.filter((e) => e.domain_code === filterDomain);
    if (filterFeature) evs = evs.filter((e) => e.feature_code === filterFeature);
    if (searchQuery.trim()) {
      const q = searchQuery.toLowerCase();
      evs = evs.filter((e) =>
        (e.title || "").toLowerCase().includes(q) ||
        (e.event_type || "").toLowerCase().includes(q)
      );
    }
    return evs;
  }, [cell, filterDomain, filterFeature, searchQuery]);

  const filteredScore = useMemo(() => {
    if (!cell) return 0;
    if (filterFeature) {
      // sum events of this feature only
      const evCount = cell.by_feature?.[filterFeature] ?? 0;
      const feat = features.find((f) => f.code === filterFeature);
      return evCount * (feat?.weight ?? 1);
    }
    if (filterDomain) {
      // sum events under this domain
      const featCodes = features.filter((f) => f.domain === filterDomain).map((f) => f.code);
      return featCodes.reduce((acc, code) => {
        const ec = cell.by_feature?.[code] ?? 0;
        const f = features.find((ff) => ff.code === code);
        return acc + ec * (f?.weight ?? 1);
      }, 0);
    }
    return cell.score;
  }, [cell, filterDomain, filterFeature, features]);

  // Domain rainbow stripe — proportions by event count
  const stripeSegments = useMemo(() => {
    if (!cell || cell.event_count === 0) return [];
    const entries = Object.entries(cell.by_domain || {});
    if (entries.length === 0) return [];
    const total = entries.reduce((a, [, v]) => a + v, 0);
    return entries.map(([code, count]) => {
      const dom = domains.find((d) => d.code === code);
      return {
        code,
        pct: (count / total) * 100,
        color: dom?.accent ?? "slate",
      };
    });
  }, [cell, domains]);

  return (
    <motion.button
      onClick={() => onSelect(date)}
      whileHover={{ scale: 1.01 }}
      whileTap={{ scale: 0.99 }}
      className={cn(
        "group relative h-[120px] w-full text-left rounded-xl border transition-all overflow-hidden flex flex-col",
        inMonth ? "border-border/30 bg-card/40" : "border-border/15 bg-card/15 opacity-60",
        selected && "border-primary/60 ring-2 ring-primary/30",
        today && !selected && "border-primary/40",
      )}
    >
      {/* Heatmap fill */}
      {intensity > 0 && (
        <div
          className="absolute inset-0 pointer-events-none"
          style={{
            background: `linear-gradient(135deg, hsl(var(--primary) / ${intensity * 0.2}), transparent 75%)`,
          }}
        />
      )}

      {/* Header row */}
      <div className="relative px-2.5 pt-2 pb-1 flex items-center justify-between">
        <div className="flex items-center gap-1.5">
          <span className={cn(
            "text-[13px] font-semibold tabular-nums",
            today ? "text-primary" : inMonth ? "text-foreground" : "text-muted-foreground/50"
          )}>{dayNum}</span>
          {today && (
            <span className="text-[8px] font-bold uppercase tracking-wider text-primary bg-primary/15 px-1 py-0.5 rounded">
              Today
            </span>
          )}
        </div>
        {filteredScore > 0 && (
          <Badge variant="secondary" className="h-4 px-1.5 text-[10px] font-bold tabular-nums bg-primary/15 text-primary border-0">
            {filteredScore}
          </Badge>
        )}
      </div>

      {/* Top events */}
      <div className="relative flex-1 px-2 py-1 space-y-0.5 overflow-hidden">
        {filteredEvents.slice(0, 3).map((ev, i) => {
          const feat = features.find((f) => f.code === ev.feature_code);
          const cls = feat ? colorClasses(feat.color) : { bg: "bg-muted/20", border: "border-border/20", text: "text-muted-foreground" };
          const Icon = feat ? iconFor(feat.icon) : Activity;
          return (
            <div key={i} className={cn("flex items-center gap-1.5 rounded px-1.5 py-0.5 border text-[10px]", cls.bg, cls.border)}>
              <Icon className={cn("h-2.5 w-2.5 shrink-0", cls.text)} />
              <span className="truncate text-foreground/80 flex-1">{ev.title}</span>
              <span className={cn("text-[9px] font-bold tabular-nums shrink-0", cls.text)}>{ev.weight}</span>
            </div>
          );
        })}
        {cell && cell.event_count > filteredEvents.length && (
          <div className="text-[9px] text-muted-foreground/60 pl-1">
            +{cell.event_count - filteredEvents.length} more
          </div>
        )}
      </div>

      {/* Domain rainbow stripe at the bottom */}
      {stripeSegments.length > 0 && (
        <div className="relative h-1.5 flex">
          {stripeSegments.map((seg) => (
            <div
              key={seg.code}
              className={cn(`bg-${seg.color}-400/70`)}
              style={{ width: `${seg.pct}%` }}
              title={`${seg.code}: ${seg.pct.toFixed(0)}%`}
            />
          ))}
        </div>
      )}
    </motion.button>
  );
}

// ── Day detail panel (events grouped by domain → feature) ────────────

function DayDetailPanel({
  date, onClose, domains, features,
}: {
  date: Date | null;
  onClose: () => void;
  domains: CalendarDomain[];
  features: CalendarFeature[];
}) {
  const dateStr = date ? format(date, "yyyy-MM-dd") : null;
  const { data, isLoading } = useDayDetail(dateStr);

  // Group: domain → feature → events[]
  const grouped = useMemo(() => {
    if (!data) return [];
    const byDomain = new Map<string, Map<string, DayDetailEvent[]>>();
    for (const ev of data.events) {
      const evWithFeat = ev as DayDetailEvent & { feature_code?: string; domain_code?: string };
      const feat = features.find((f) => f.code === evWithFeat.feature_code);
      const domainCode = feat?.domain ?? "system";
      const featureCode = feat?.code ?? "system.errors";
      const domMap = byDomain.get(domainCode) ?? new Map();
      const featList = domMap.get(featureCode) ?? [];
      featList.push(ev);
      domMap.set(featureCode, featList);
      byDomain.set(domainCode, domMap);
    }
    return Array.from(byDomain.entries())
      .map(([domainCode, featMap]) => {
        const domain = domains.find((d) => d.code === domainCode);
        const featuresArr = Array.from(featMap.entries())
          .map(([featureCode, evs]) => ({
            feature: features.find((f) => f.code === featureCode),
            events: evs.sort((a, b) => b.weight - a.weight),
            total: evs.reduce((acc, e) => acc + e.weight, 0),
          }))
          .sort((a, b) => b.total - a.total);
        const domainTotal = featuresArr.reduce((acc, f) => acc + f.total, 0);
        return { domain, domainCode, features: featuresArr, total: domainTotal };
      })
      .sort((a, b) => b.total - a.total);
  }, [data, domains, features]);

  if (!date) return null;

  return (
    <motion.aside
      initial={{ x: 40, opacity: 0 }}
      animate={{ x: 0, opacity: 1 }}
      exit={{ x: 40, opacity: 0 }}
      transition={{ duration: 0.2 }}
      className="rounded-2xl border border-border/30 bg-card/50 overflow-hidden flex flex-col h-full"
    >
      {/* Header */}
      <div className="px-5 py-4 border-b border-border/20 flex items-start justify-between">
        <div>
          <p className="text-[10px] uppercase tracking-wider text-muted-foreground/60">
            {isToday(date) ? "Today · " : ""}{format(date, "EEEE")}
          </p>
          <h3 className="text-lg font-bold text-foreground tabular-nums leading-tight">
            {format(date, "MMMM d")}
          </h3>
          {data && (
            <div className="flex items-center gap-3 mt-1.5">
              <span className="flex items-center gap-1 text-xs">
                <Sparkles className="h-3 w-3 text-primary" />
                <span className="font-semibold text-foreground tabular-nums">{data.score}</span>
                <span className="text-muted-foreground/60">pts</span>
              </span>
              <span className="text-muted-foreground/30">·</span>
              <span className="text-xs text-muted-foreground/80">
                <span className="font-semibold text-foreground tabular-nums">{data.event_count}</span>
                {" event" + (data.event_count === 1 ? "" : "s")}
              </span>
            </div>
          )}
        </div>
        <Button variant="ghost" size="icon" onClick={onClose} className="h-7 w-7 -mr-2 -mt-1">
          <X className="h-4 w-4" />
        </Button>
      </div>

      {/* Hourly histogram — shows when activity clusters during the day.
          24 bars, one per hour, normalized to the busiest hour.
          Derived from /calendar/day's hour_histogram; no hardcoded buckets. */}
      {data && data.hour_histogram && data.hour_histogram.some((v) => v > 0) && (
        <div className="px-5 py-2.5 border-b border-border/15 space-y-1">
          <div className="flex items-center justify-between text-[10px] text-muted-foreground/60">
            <span className="uppercase tracking-wider font-medium">Hourly cadence</span>
            <span className="tabular-nums">
              peak {Math.max(...data.hour_histogram)} ev @ {data.hour_histogram.indexOf(Math.max(...data.hour_histogram))}:00
            </span>
          </div>
          <div className="flex items-end gap-0.5 h-8">
            {data.hour_histogram.map((count, hour) => {
              const peak = Math.max(...data.hour_histogram, 1);
              const pct = (count / peak) * 100;
              return (
                <div
                  key={hour}
                  className={cn(
                    "flex-1 rounded-sm transition-colors",
                    count === 0 ? "bg-muted/10" : "bg-primary/40 hover:bg-primary/60",
                  )}
                  style={{ height: count === 0 ? "2px" : `${Math.max(pct, 8)}%` }}
                  title={`${hour.toString().padStart(2, "0")}:00 — ${count} event${count === 1 ? "" : "s"}`}
                />
              );
            })}
          </div>
          <div className="flex justify-between text-[8px] text-muted-foreground/40 tabular-nums">
            <span>00</span>
            <span>06</span>
            <span>12</span>
            <span>18</span>
            <span>23</span>
          </div>
        </div>
      )}

      {/* Body */}
      <div className="flex-1 overflow-y-auto scrollbar-thin px-3 py-3 space-y-4">
        {isLoading && (
          <div className="space-y-2 px-2">
            {Array.from({ length: 4 }).map((_, i) => (
              <div key={i} className="h-12 rounded-lg bg-muted/20 animate-pulse" />
            ))}
          </div>
        )}

        {!isLoading && data && data.events.length === 0 && (
          <div className="text-center py-12 px-4">
            <CalendarIcon className="h-7 w-7 text-muted-foreground/30 mx-auto mb-2" />
            <p className="text-sm text-foreground/60">No activity on this day</p>
            <p className="text-[11px] text-muted-foreground/50 mt-1">
              Pipeline events will appear here as they happen
            </p>
          </div>
        )}

        {!isLoading && grouped.map(({ domain, domainCode, features: featGroups, total }) => {
          const domCls = colorClasses(domain?.accent ?? "slate");
          const DomainIcon = iconFor(domain?.icon ?? "Activity");
          return (
            <div key={domainCode} className="space-y-2">
              {/* Domain header */}
              <div className={cn("flex items-center gap-2 px-2 py-1.5 rounded-lg border", domCls.bg, domCls.border)}>
                <DomainIcon className={cn("h-3.5 w-3.5", domCls.text)} />
                <span className={cn("text-xs font-semibold uppercase tracking-wider", domCls.text)}>
                  {domain?.label ?? domainCode}
                </span>
                <span className="text-[10px] text-muted-foreground/60 ml-auto tabular-nums">
                  {total} pts
                </span>
              </div>
              {/* Feature subgroups */}
              {featGroups.map(({ feature, events, total: featTotal }) => {
                const featCls = feature ? colorClasses(feature.color) : domCls;
                const FeatIcon = feature ? iconFor(feature.icon) : DomainIcon;
                return (
                  <div key={feature?.code ?? "x"} className="pl-3 space-y-1">
                    <div className="flex items-center gap-1.5">
                      <FeatIcon className={cn("h-3 w-3", featCls.text)} />
                      <span className="text-[11px] font-medium text-foreground/90">{feature?.label ?? "Other"}</span>
                      <span className="text-[10px] text-muted-foreground/50 tabular-nums">
                        {events.length} · {featTotal}pts
                      </span>
                      {feature?.deep_link && (
                        <Link
                          to={feature.deep_link}
                          className="ml-auto text-[10px] text-muted-foreground/50 hover:text-primary flex items-center gap-0.5"
                        >
                          open <ExternalLink className="h-2.5 w-2.5" />
                        </Link>
                      )}
                    </div>
                    <div className="space-y-1 pl-4">
                      {events.map((ev) => {
                        const entityLabel = (ev as DayDetailEvent).entity_label;
                        const deepLink = (ev as DayDetailEvent).deep_link;
                        // Container: clickable if deep_link resolves to a specific entity.
                        const rowBody = (
                          <div className="flex items-start justify-between gap-2">
                            <div className="min-w-0 flex-1">
                              <p className="text-xs font-medium text-foreground truncate">
                                {entityLabel || ev.title}
                              </p>
                              <div className="flex items-center gap-2 mt-0.5 text-[10px] text-muted-foreground/60">
                                <span className="flex items-center gap-1">
                                  <Clock className="h-2.5 w-2.5" />
                                  {format(parseISO(ev.occurred_at), "h:mm a")}
                                </span>
                                {entityLabel && ev.title && (
                                  <span className="opacity-70 truncate">{ev.title}</span>
                                )}
                                <span className="font-mono opacity-50 truncate">{ev.event_type}</span>
                              </div>
                            </div>
                            <div className="flex items-center gap-1 shrink-0">
                              <Badge variant="outline" className={cn("text-[9px] px-1.5 py-0 h-4 tabular-nums border-0", featCls.bg, featCls.text)}>
                                +{ev.weight}
                              </Badge>
                              {deepLink && (
                                <ExternalLink className="h-2.5 w-2.5 text-muted-foreground/50" />
                              )}
                            </div>
                          </div>
                        );
                        const rowCls = cn(
                          "rounded-lg border px-2.5 py-1.5 transition-colors bg-background/40",
                          featCls.border,
                          deepLink ? "hover:bg-muted/30 cursor-pointer" : "hover:bg-muted/15",
                        );
                        return deepLink ? (
                          <Link key={ev.id} to={deepLink} className={rowCls}>
                            {rowBody}
                          </Link>
                        ) : (
                          <div key={ev.id} className={rowCls}>
                            {rowBody}
                          </div>
                        );
                      })}
                    </div>
                  </div>
                );
              })}
            </div>
          );
        })}
      </div>
    </motion.aside>
  );
}

// ── Main page ────────────────────────────────────────────────────────

export function CalendarPage() {
  // URL-backed state so refresh/share preserves month + filters.
  const [params, setParams] = useSearchParams();
  const initialMonth = (() => {
    const m = params.get("m");
    if (m) {
      const parsed = parseISO(m + "-01");
      if (!isNaN(parsed.getTime())) return parsed;
    }
    return new Date();
  })();
  const [monthAnchor, setMonthAnchor] = useState(initialMonth);
  const [selectedDay, setSelectedDay] = useState<Date | null>(() => {
    const d = params.get("d");
    if (d) {
      const parsed = parseISO(d);
      if (!isNaN(parsed.getTime())) return parsed;
    }
    return new Date();
  });
  const [filterDomain, setFilterDomain] = useState<string | null>(params.get("domain"));
  const [filterFeature, setFilterFeature] = useState<string | null>(params.get("feature"));
  const [streamCollapsed, setStreamCollapsed] = useState(false);
  const [searchQuery, setSearchQuery] = useState("");

  // ── Top-level view mode ───────────────────────────────────────────
  // The calendar surface unifies three lenses on the user's time:
  //   "schedule" (default) — Month/Week/Day grid of forward-looking events.
  //   "agenda"             — Today/Tomorrow/Week/Next-week list view.
  //   "activity"           — retrospective heatmap of pipeline events.
  // URL param `view` keeps refresh/share lossless.
  type CalendarView = "schedule" | "agenda" | "activity";
  const initialView = ((): CalendarView => {
    const v = params.get("view");
    if (v === "schedule" || v === "agenda" || v === "activity") return v;
    return "schedule";
  })();
  const [view, setView] = useState<CalendarView>(initialView);

  // Schedule view local state — anchor + Month/Week/Day mode.
  const [scheduleMode, setScheduleMode] = useState<ScheduleMode>(() => {
    const m = params.get("smode");
    if (m === "month" || m === "week" || m === "day") return m;
    return "week";
  });
  const [scheduleAnchor, setScheduleAnchor] = useState<Date>(() => {
    const sd = params.get("sd");
    if (sd) {
      const parsed = parseISO(sd);
      if (!isNaN(parsed.getTime())) return parsed;
    }
    return new Date();
  });

  // EventComposer state — controlled at the page level so any inner
  // surface (Today panel, Schedule grid, Agenda row, Suggestions card)
  // can pop the modal with create/edit defaults.
  const [composerOpen, setComposerOpen] = useState(false);
  const [composerInitial, setComposerInitial] = useState<EventComposerInitial | null>(null);
  const [composerDefaults, setComposerDefaults] = useState<EventComposerInitial | null>(null);

  // Coerce nullable fields from CalendarScheduledEvent into the
  // CreateEventPayload shape the composer expects (`null` → undefined).
  function openCreate(defaults?: Partial<CalendarScheduledEvent>) {
    setComposerInitial(null);
    if (!defaults) {
      setComposerDefaults(null);
    } else {
      const cleaned: EventComposerInitial = {
        event_type: defaults.event_type ?? undefined,
        title: defaults.title ?? undefined,
        description: defaults.description ?? undefined,
        start_at: defaults.start_at ?? undefined,
        end_at: defaults.end_at ?? undefined,
        all_day: defaults.all_day ?? undefined,
        timezone: defaults.timezone ?? undefined,
        location: defaults.location ?? undefined,
        video_link: defaults.video_link ?? undefined,
        priority: defaults.priority ?? undefined,
        color: defaults.color ?? undefined,
        job_id: defaults.job_id ?? undefined,
        contact_id: defaults.contact_id ?? undefined,
        application_id: defaults.application_id ?? undefined,
        company_id: defaults.company_id ?? undefined,
        reminder_minutes: defaults.reminder_minutes ?? undefined,
        recurrence_rule: defaults.recurrence_rule ?? undefined,
        source: defaults.source ?? undefined,
        meta: defaults.meta ?? undefined,
      };
      setComposerDefaults(cleaned);
    }
    setComposerOpen(true);
  }

  function openEdit(event: CalendarScheduledEvent) {
    setComposerInitial({
      id: event.id,
      event_type: event.event_type,
      title: event.title,
      description: event.description ?? undefined,
      start_at: event.start_at,
      end_at: event.end_at ?? undefined,
      all_day: event.all_day,
      location: event.location ?? undefined,
      video_link: event.video_link ?? undefined,
      priority: event.priority,
      reminder_minutes: event.reminder_minutes ?? undefined,
      job_id: event.job_id ?? undefined,
      contact_id: event.contact_id ?? undefined,
      application_id: event.application_id ?? undefined,
      company_id: event.company_id ?? undefined,
      status: event.status,
      meta: event.meta,
    });
    setComposerDefaults(null);
    setComposerOpen(true);
  }

  function acceptSuggestion(s: CalendarSuggestion) {
    openCreate({
      event_type: s.event_type,
      title: s.title,
      start_at: s.suggested_start,
      end_at: s.suggested_end ?? null,
      priority: s.priority,
      job_id: s.job_id ?? null,
      contact_id: s.contact_id ?? null,
      application_id: s.application_id ?? null,
      company_id: s.company_id ?? null,
      source: "suggestion",
      meta: { ...s.meta, kind: s.kind, rationale: s.rationale } as Record<string, unknown>,
    });
  }

  // Sync state → URL (debounced lightly by react batching).
  useEffect(() => {
    const next = new URLSearchParams(params);
    next.set("m", format(monthAnchor, "yyyy-MM"));
    if (selectedDay) next.set("d", format(selectedDay, "yyyy-MM-dd")); else next.delete("d");
    if (filterDomain) next.set("domain", filterDomain); else next.delete("domain");
    if (filterFeature) next.set("feature", filterFeature); else next.delete("feature");
    next.set("view", view);
    next.set("smode", scheduleMode);
    next.set("sd", format(scheduleAnchor, "yyyy-MM-dd"));
    setParams(next, { replace: true });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [monthAnchor, selectedDay, filterDomain, filterFeature, view, scheduleMode, scheduleAnchor]);

  const year = monthAnchor.getFullYear();
  const month = monthAnchor.getMonth() + 1;
  const { data: monthData, isLoading } = useMonthStats(year, month);
  const { data: catalog } = useCalendarFeatures();
  const { data: streak } = useStreak(90);
  const { data: compare } = useMonthCompare(year, month);

  const domains = catalog?.domains ?? [];
  const features = catalog?.features ?? [];

  const days = useMemo(() => {
    const start = startOfWeek(startOfMonth(monthAnchor), { weekStartsOn: 0 });
    const end = endOfWeek(endOfMonth(monthAnchor), { weekStartsOn: 0 });
    return eachDayOfInterval({ start, end });
  }, [monthAnchor]);

  const cellByDate = useMemo(() => {
    if (!monthData) return new Map<string, MonthDayCell>();
    const m = new Map<string, MonthDayCell>();
    for (const d of monthData.days) m.set(d.date, d);
    return m;
  }, [monthData]);

  const peakScore = monthData?.peak_score ?? 1;

  // Domain totals (events + score)
  const domainTotals = useMemo(() => {
    const out = new Map<string, { events: number; score: number }>();
    for (const dom of domains) {
      const events = monthData?.month_by_domain?.[dom.code] ?? 0;
      const score = features
        .filter((f) => f.domain === dom.code)
        .reduce((acc, f) => acc + (monthData?.month_score_by_feature?.[f.code] ?? 0), 0);
      out.set(dom.code, { events, score });
    }
    return out;
  }, [domains, features, monthData]);

  // Filter feature list when a domain is selected
  const visibleFeatures = useMemo(() => {
    if (!filterDomain) return features;
    return features.filter((f) => f.domain === filterDomain);
  }, [features, filterDomain]);

  // Top feature label for KPI
  const topFeatureMeta = monthData?.top_features?.[0]
    ? features.find((f) => f.code === monthData.top_features[0].code)
    : null;

  return (
    <div className="space-y-4 pb-6">
      {/* ── Top bar — view tabs + iCal export ─────────────────────── */}
      <div className="flex items-center gap-3 flex-wrap">
        <div className="flex items-center gap-3">
          <div className="h-10 w-10 rounded-xl bg-gradient-to-br from-primary/25 to-violet-500/20 flex items-center justify-center border border-primary/15">
            <CalendarIcon className="h-4 w-4 text-primary" />
          </div>
          <div className="leading-tight">
            <p className="text-[10px] uppercase tracking-wider text-muted-foreground/60">Calendar</p>
            <h1 className="text-lg font-bold text-foreground">
              {view === "schedule" ? "Schedule" : view === "agenda" ? "Agenda" : "Activity Map"}
            </h1>
          </div>
        </div>

        <div className="flex items-center rounded-xl border border-border/30 overflow-hidden">
          {[
            { key: "schedule" as const, label: "Schedule", icon: CalendarRange },
            { key: "agenda" as const, label: "Agenda", icon: ListTodo },
            { key: "activity" as const, label: "Activity", icon: BarChart3 },
          ].map((t) => {
            const Icon = t.icon;
            const active = view === t.key;
            return (
              <button
                key={t.key}
                onClick={() => setView(t.key)}
                className={cn(
                  "flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium transition-colors",
                  active ? "bg-primary/15 text-primary" : "text-muted-foreground hover:text-foreground hover:bg-muted/15",
                )}
              >
                <Icon className="h-3.5 w-3.5" />
                {t.label}
              </button>
            );
          })}
        </div>

        <div className="flex-1" />

        <div className="flex items-center gap-2">
          <a
            href={calendarIcsExportUrl({ daysPast: 30, daysFuture: 180 })}
            target="_blank"
            rel="noreferrer"
            className="inline-flex items-center gap-1.5 rounded-lg border border-border/30 bg-card/40 px-3 py-1.5 text-xs font-medium text-muted-foreground hover:text-foreground hover:border-border/50 transition-colors"
            title="Download an iCalendar (.ics) feed importable to Google / Apple / Outlook"
          >
            <Download className="h-3.5 w-3.5" />
            Export .ics
          </a>
          <button
            onClick={() => openCreate()}
            className="inline-flex items-center gap-1.5 rounded-lg bg-primary text-primary-foreground px-3 py-1.5 text-xs font-medium hover:bg-primary/90 transition-colors"
          >
            <Plus className="h-3.5 w-3.5" />
            New event
          </button>
        </div>
      </div>

      {/* ── Schedule view ─────────────────────────────────────────── */}
      {view === "schedule" && (
        <div className="space-y-4">
          <TodayPanel onEdit={openEdit} onCreate={() => openCreate()} />
          <SuggestionsDrawer onAccept={acceptSuggestion} stacked={false} />
          <ScheduleView
            mode={scheduleMode}
            onModeChange={setScheduleMode}
            anchor={scheduleAnchor}
            onAnchorChange={setScheduleAnchor}
            onCreate={(iso) => openCreate({ start_at: iso })}
            onEdit={openEdit}
          />
        </div>
      )}

      {/* ── Agenda view ───────────────────────────────────────────── */}
      {view === "agenda" && (
        <div className="grid grid-cols-1 lg:grid-cols-[1fr_320px] gap-4">
          <div className="space-y-4">
            <TodayPanel onEdit={openEdit} onCreate={() => openCreate()} />
            <AgendaView onEdit={openEdit} />
          </div>
          <div className="space-y-3 lg:sticky lg:top-4 lg:self-start">
            <SuggestionsDrawer onAccept={acceptSuggestion} stacked />
          </div>
        </div>
      )}

      {/* ── Activity view (existing retrospective heatmap) ────────── */}
      {view === "activity" && (
      <>
      {/* Hero */}
      <motion.div
        initial={{ opacity: 0, y: -8 }} animate={{ opacity: 1, y: 0 }}
        className="rounded-2xl border border-border/30 bg-gradient-to-br from-card via-card/80 to-card/60 p-5"
      >
        <div className="flex items-center justify-between gap-4 flex-wrap">
          {/* Month nav */}
          <div className="flex items-center gap-3">
            <div className="h-12 w-12 rounded-xl bg-gradient-to-br from-primary/25 to-violet-500/20 flex items-center justify-center border border-primary/15">
              <CalendarIcon className="h-5 w-5 text-primary" />
            </div>
            <div>
              <p className="text-[10px] uppercase tracking-wider text-muted-foreground/60">Pipeline Activity</p>
              <h1 className="text-xl font-bold text-foreground leading-tight">{format(monthAnchor, "MMMM yyyy")}</h1>
            </div>
            <div className="flex items-center gap-1 ml-2">
              <Button variant="outline" size="icon" className="h-8 w-8 rounded-lg" onClick={() => setMonthAnchor(subMonths(monthAnchor, 1))}>
                <ChevronLeft className="h-4 w-4" />
              </Button>
              <Button variant="outline" size="sm" className="h-8 rounded-lg text-xs px-3" onClick={() => { const t = new Date(); setMonthAnchor(t); setSelectedDay(t); }}>
                Today
              </Button>
              <Button variant="outline" size="icon" className="h-8 w-8 rounded-lg" onClick={() => setMonthAnchor(addMonths(monthAnchor, 1))}>
                <ChevronRight className="h-4 w-4" />
              </Button>
            </div>
          </div>

          {/* KPIs */}
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 flex-1 max-w-2xl">
            <StatTile icon={Sparkles} label="Total points" value={monthData?.month_total ?? 0} accent="primary" />
            <StatTile
              icon={Activity}
              label="Active days"
              value={monthData?.active_days ?? 0}
              suffix={`/ ${days.filter((d) => isSameMonth(d, monthAnchor)).length}`}
              accent="emerald"
            />
            <StatTile
              icon={Flame}
              label="Peak day"
              value={monthData?.peak_score ?? 0}
              suffix={monthData?.peak_day ? format(parseISO(monthData.peak_day), "MMM d") : ""}
              accent="amber"
            />
            <StatTile
              icon={TrendingUp}
              label="Top feature"
              value={topFeatureMeta?.label ?? "—"}
              suffix={topFeatureMeta ? `${monthData?.top_features?.[0]?.score ?? 0} pts` : ""}
              accent="violet"
            />
          </div>
        </div>

        {/* Domain pulse pills + streak + MoM delta */}
        <div className="mt-4 flex items-center gap-2 flex-wrap">
          <button
            onClick={() => { setFilterDomain(null); setFilterFeature(null); }}
            className={cn(
              "flex items-center gap-1.5 rounded-lg border px-2.5 py-1.5 text-xs font-medium transition-all",
              !filterDomain && !filterFeature
                ? "border-primary/40 bg-primary/10 text-primary"
                : "border-border/30 text-muted-foreground hover:text-foreground hover:border-border/50",
            )}
          >
            <Zap className="h-3 w-3" /> All
          </button>
          {domains.map((dom) => {
            const totals = domainTotals.get(dom.code) ?? { events: 0, score: 0 };
            return (
              <DomainPulse
                key={dom.code}
                domain={dom}
                total={totals.events}
                score={totals.score}
                active={filterDomain === dom.code}
                onClick={() => {
                  setFilterDomain(filterDomain === dom.code ? null : dom.code);
                  setFilterFeature(null);
                }}
              />
            );
          })}

          <div className="flex-1" />

          {/* Streak pill — consecutive active days. Derived purely from the
              server's /streak endpoint, no client-side hardcoding. */}
          {streak && (
            <div
              className="inline-flex items-center gap-1.5 rounded-lg border border-amber-500/30 bg-amber-500/[0.05] px-2.5 py-1.5 text-xs"
              title={`Current streak ${streak.current}d · longest ${streak.longest}d in last ${streak.window_days}d`}
            >
              <Flame className={cn("h-3 w-3", streak.current > 0 ? "text-amber-400" : "text-muted-foreground")} />
              <span className="text-foreground/90 tabular-nums font-semibold">{streak.current}</span>
              <span className="text-[10px] text-muted-foreground/60">day streak</span>
              {streak.longest > streak.current && (
                <span className="text-[10px] text-muted-foreground/50 ml-1">
                  · best {streak.longest}
                </span>
              )}
            </div>
          )}

          {/* Month-over-month delta pill */}
          {compare && compare.previous_total > 0 && (
            <div
              className={cn(
                "inline-flex items-center gap-1 rounded-lg border px-2.5 py-1.5 text-xs tabular-nums",
                compare.current_total >= compare.previous_total
                  ? "border-emerald-500/30 bg-emerald-500/[0.05] text-emerald-400"
                  : "border-rose-500/30 bg-rose-500/[0.05] text-rose-400",
              )}
              title={`This month ${compare.current_total} pts vs last month ${compare.previous_total} pts`}
            >
              {compare.current_total >= compare.previous_total
                ? <TrendingUp className="h-3 w-3" />
                : <TrendingDown className="h-3 w-3" />}
              <span className="font-semibold">
                {compare.previous_total === 0
                  ? "new"
                  : `${compare.current_total >= compare.previous_total ? "+" : ""}${Math.round(((compare.current_total - compare.previous_total) / compare.previous_total) * 100)}%`}
              </span>
              <span className="text-[10px] opacity-70">vs last mo</span>
            </div>
          )}
        </div>
      </motion.div>

      {/* Feature Stream — collapsible */}
      <motion.div
        initial={{ opacity: 0, y: 4 }} animate={{ opacity: 1, y: 0 }} transition={{ delay: 0.05 }}
        className="rounded-2xl border border-border/30 bg-card/40 overflow-hidden"
      >
        <button
          onClick={() => setStreamCollapsed(!streamCollapsed)}
          className="w-full px-5 py-3 flex items-center justify-between hover:bg-muted/10 transition-colors border-b border-border/20"
        >
          <div className="flex items-center gap-2">
            <Activity className="h-3.5 w-3.5 text-primary" />
            <p className="text-xs font-semibold text-foreground">Feature Streams</p>
            <p className="text-[10px] text-muted-foreground/60">
              {visibleFeatures.length} feature{visibleFeatures.length === 1 ? "" : "s"} ·
              week-over-week activity
              {filterDomain ? ` · filtered to ${domains.find((d) => d.code === filterDomain)?.label}` : ""}
            </p>
          </div>
          {streamCollapsed
            ? <ChevronDown className="h-4 w-4 text-muted-foreground/60" />
            : <ChevronUp className="h-4 w-4 text-muted-foreground/60" />}
        </button>
        <AnimatePresence>
          {!streamCollapsed && (
            <motion.div
              initial={{ height: 0, opacity: 0 }}
              animate={{ height: "auto", opacity: 1 }}
              exit={{ height: 0, opacity: 0 }}
              transition={{ duration: 0.2 }}
              className="overflow-hidden"
            >
              <div className="px-3 py-2 grid grid-cols-1 lg:grid-cols-2 gap-x-4 gap-y-1">
                {visibleFeatures.map((feat) => {
                  const stream = monthData?.feature_streams?.[feat.code];
                  const total = monthData?.month_by_feature?.[feat.code] ?? 0;
                  const score = monthData?.month_score_by_feature?.[feat.code] ?? 0;
                  // Skip if no data and showing all (declutter)
                  if (!filterDomain && total === 0) return null;
                  return (
                    <FeatureStreamRow
                      key={feat.code}
                      feature={feat}
                      weekly={stream ?? Array(monthData?.week_count ?? 4).fill(0)}
                      total={total}
                      score={score}
                      delta={compare?.features?.[feat.code]}
                      isFiltered={filterFeature === feat.code}
                      onFilter={() => setFilterFeature(filterFeature === feat.code ? null : feat.code)}
                    />
                  );
                })}
                {visibleFeatures.every((f) => (monthData?.month_by_feature?.[f.code] ?? 0) === 0) && !filterDomain && (
                  <p className="col-span-full px-3 py-6 text-center text-[11px] text-muted-foreground/60">
                    No feature activity yet this month — events will populate as the pipeline runs.
                  </p>
                )}
              </div>
            </motion.div>
          )}
        </AnimatePresence>
      </motion.div>

      {/* Search bar — client-side filter on day titles + entity labels. */}
      <div className="flex items-center gap-2">
        <div className="relative flex-1 max-w-sm">
          <SearchIcon className="absolute left-2.5 top-1/2 -translate-y-1/2 h-3.5 w-3.5 text-muted-foreground/60" />
          <Input
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder="Search events by title, company, role..."
            className="pl-8 h-8 text-xs"
          />
          {searchQuery && (
            <button
              onClick={() => setSearchQuery("")}
              className="absolute right-2 top-1/2 -translate-y-1/2 text-muted-foreground/60 hover:text-foreground"
            >
              <X className="h-3 w-3" />
            </button>
          )}
        </div>
        {(filterDomain || filterFeature || searchQuery) && (
          <button
            onClick={() => {
              setFilterDomain(null);
              setFilterFeature(null);
              setSearchQuery("");
            }}
            className="text-[10px] text-muted-foreground/70 hover:text-foreground inline-flex items-center gap-1"
          >
            <X className="h-2.5 w-2.5" /> Clear filters
          </button>
        )}
        <div className="flex-1" />
        <span className="text-[10px] text-muted-foreground/60">
          {filterDomain && `Domain: ${domains.find((d) => d.code === filterDomain)?.label} · `}
          {filterFeature && `Feature: ${features.find((f) => f.code === filterFeature)?.label}`}
        </span>
      </div>

      {/* Main grid + side panel */}
      <div className="grid grid-cols-1 lg:grid-cols-[1fr_360px] gap-4">
        <motion.div
          initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }} transition={{ delay: 0.1 }}
          className="rounded-2xl border border-border/30 bg-card/40 overflow-hidden"
        >
          {/* Weekday header */}
          <div className="grid grid-cols-7 border-b border-border/20 bg-card/50">
            {["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"].map((d) => (
              <div key={d} className="px-2 py-2.5 text-[10px] font-semibold uppercase tracking-wider text-muted-foreground/70 text-center">
                {d}
              </div>
            ))}
          </div>

          {/* Day grid */}
          <div className="p-2.5 grid grid-cols-7 gap-1.5">
            {isLoading
              ? Array.from({ length: 35 }).map((_, i) => (
                  <div key={i} className="h-[120px] rounded-xl bg-muted/15 animate-pulse" />
                ))
              : days.map((d) => {
                  const dateStr = format(d, "yyyy-MM-dd");
                  const cell = cellByDate.get(dateStr);
                  const intensity = cell ? intensityFor(cell.score, peakScore) : 0;
                  return (
                    <DayCell
                      key={dateStr}
                      date={d}
                      monthAnchor={monthAnchor}
                      cell={cell}
                      intensity={intensity}
                      selected={selectedDay ? isSameDay(d, selectedDay) : false}
                      onSelect={setSelectedDay}
                      filterDomain={filterDomain}
                      filterFeature={filterFeature}
                      searchQuery={searchQuery}
                      domains={domains}
                      features={features}
                    />
                  );
                })}
          </div>

          {/* Legend — dynamic. Top 6 features by weight straight from the
              taxonomy endpoint (no hardcoding). Click any chip to filter
              the grid to just that feature, same as the stream rows. */}
          <div className="px-3 py-2.5 border-t border-border/15 flex items-start justify-between flex-wrap gap-2">
            <div className="flex items-center gap-2 text-[10px] text-muted-foreground/60">
              <span>Heatmap</span>
              <div className="flex gap-0.5">
                {[0.1, 0.25, 0.45, 0.7, 1].map((v) => (
                  <div key={v} className="h-3 w-5 rounded" style={{ background: `hsl(var(--primary) / ${v * 0.4})` }} />
                ))}
              </div>
              <span className="ml-2">·</span>
              <span>Bottom stripe = domain mix</span>
            </div>
            <div className="flex items-center gap-1 flex-wrap justify-end">
              {features
                .slice()
                .sort((a, b) => b.weight - a.weight)
                .slice(0, 8)
                .map((f) => {
                  const cls = colorClasses(f.color);
                  const isFiltered = filterFeature === f.code;
                  return (
                    <button
                      key={f.code}
                      onClick={() => setFilterFeature(isFiltered ? null : f.code)}
                      title={`${f.label} events = ${f.weight} pts each`}
                      className={cn(
                        "inline-flex items-center gap-1 px-1.5 py-0.5 rounded border text-[10px] transition-colors",
                        isFiltered
                          ? cn(cls.bg, cls.border, cls.text)
                          : "border-border/20 text-muted-foreground/70 hover:text-foreground hover:bg-muted/20",
                      )}
                    >
                      <span>{f.label}</span>
                      <span className={cn("font-bold tabular-nums", isFiltered ? cls.text : "text-foreground/80")}>
                        {f.weight}
                      </span>
                    </button>
                  );
                })}
            </div>
          </div>
        </motion.div>

        {/* Side panel */}
        <div className="lg:h-[calc(100vh-220px)] lg:sticky lg:top-4">
          <AnimatePresence mode="wait">
            {selectedDay ? (
              <DayDetailPanel
                key={format(selectedDay, "yyyy-MM-dd")}
                date={selectedDay}
                onClose={() => setSelectedDay(null)}
                domains={domains}
                features={features}
              />
            ) : (
              <motion.div initial={{ opacity: 0 }} animate={{ opacity: 1 }} className="rounded-2xl border border-border/30 bg-card/30 p-8 text-center h-full flex flex-col items-center justify-center">
                <div className="h-12 w-12 rounded-xl bg-muted/20 flex items-center justify-center mb-3">
                  <CalendarIcon className="h-5 w-5 text-muted-foreground/50" />
                </div>
                <p className="text-sm font-medium text-foreground/80">Select a day</p>
                <p className="text-xs text-muted-foreground/60 mt-1">
                  Click any cell to see all events grouped by domain → feature
                </p>
              </motion.div>
            )}
          </AnimatePresence>
        </div>
      </div>
      </>
      )}

      {/* ── EventComposer (shared modal across all views) ─────────── */}
      <EventComposer
        open={composerOpen}
        onOpenChange={setComposerOpen}
        initialEvent={composerInitial}
        defaults={composerDefaults ?? undefined}
        onSaved={() => { /* invalidation handled inside the mutations */ }}
      />
    </div>
  );
}

export default CalendarPage;
