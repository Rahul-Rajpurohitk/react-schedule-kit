/**
 * Single source of truth for visual styling of calendar events. The
 * backend ships a `color` token (tailwind base name, e.g. "violet") on
 * every event; the frontend resolves that token here so chips, modals,
 * day cells, and the agenda all share one palette without each
 * component re-deriving the class strings.
 */
import {
  Activity,
  AlarmClock,
  Award,
  BookOpen,
  Briefcase,
  Calendar,
  Coffee,
  Compass,
  Flag,
  GraduationCap,
  Headphones,
  type LucideIcon,
  Mail,
  Mic,
  Phone,
  Send,
  Sparkles,
  Star,
  Target,
  Users,
  Video,
  Zap,
} from "lucide-react";
import type {
  CalendarEventPriority,
  CalendarEventStatus,
  CalendarEventType,
} from "@/api/queries/useCalendar";

export interface EventClassSet {
  /** Foreground text color (badge text, icon, accent typography). */
  text: string;
  /** Subtle tinted background (chip pill, day-cell tile). */
  bg: string;
  /** Saturated background — used on hero buttons + selected segments. */
  bgSolid: string;
  /** Border in the same family as bg. */
  border: string;
  /** Ring color for active/focus state. */
  ring: string;
  /** Hex color for SVG inline styles + iCal. */
  hex: string;
}

const HEX_BY_TOKEN: Record<string, string> = {
  violet: "#8B5CF6",
  blue: "#3B82F6",
  red: "#EF4444",
  emerald: "#10B981",
  cyan: "#06B6D4",
  amber: "#F59E0B",
  pink: "#EC4899",
  slate: "#64748B",
  indigo: "#6366F1",
  rose: "#F43F5E",
  green: "#22C55E",
  orange: "#F97316",
  teal: "#14B8A6",
};

export function eventClasses(token?: string | null): EventClassSet {
  const c = token && HEX_BY_TOKEN[token] ? token : "slate";
  return {
    text: `text-${c}-400`,
    bg: `bg-${c}-500/10`,
    bgSolid: `bg-${c}-500`,
    border: `border-${c}-500/30`,
    ring: `ring-${c}-500/40`,
    hex: HEX_BY_TOKEN[c] ?? HEX_BY_TOKEN.slate,
  };
}

export const EVENT_TYPE_ICON: Record<CalendarEventType, LucideIcon> = {
  interview: Video,
  follow_up: Mail,
  deadline: Flag,
  deep_work: BookOpen,
  intro_call: Phone,
  prep: GraduationCap,
  networking: Users,
  reminder: AlarmClock,
  custom: Calendar,
};

export const EVENT_TYPE_DEFAULT_COLOR: Record<CalendarEventType, string> = {
  interview: "violet",
  follow_up: "blue",
  deadline: "red",
  deep_work: "emerald",
  intro_call: "cyan",
  prep: "amber",
  networking: "pink",
  reminder: "slate",
  custom: "indigo",
};

export const EVENT_TYPE_LABEL: Record<CalendarEventType, string> = {
  interview: "Interview",
  follow_up: "Follow-up",
  deadline: "Deadline",
  deep_work: "Deep Work",
  intro_call: "Intro Call",
  prep: "Prep",
  networking: "Networking",
  reminder: "Reminder",
  custom: "Custom",
};

export const EVENT_TYPES_ORDERED: CalendarEventType[] = [
  "interview",
  "follow_up",
  "deadline",
  "prep",
  "intro_call",
  "deep_work",
  "networking",
  "reminder",
  "custom",
];

export const PRIORITY_LABEL: Record<CalendarEventPriority, string> = {
  low: "Low",
  normal: "Normal",
  high: "High",
  critical: "Critical",
};

export const PRIORITY_TONE: Record<CalendarEventPriority, string> = {
  low: "text-slate-400",
  normal: "text-blue-400",
  high: "text-amber-400",
  critical: "text-red-400",
};

export const STATUS_LABEL: Record<CalendarEventStatus, string> = {
  scheduled: "Scheduled",
  completed: "Completed",
  cancelled: "Cancelled",
  no_show: "No-show",
  rescheduled: "Rescheduled",
};

// Sidebar / unrelated icons re-exported so importers don't need a
// second import line.
export {
  Activity,
  Award,
  Briefcase,
  Calendar,
  Coffee,
  Compass,
  Headphones,
  Mic,
  Send,
  Sparkles,
  Star,
  Target,
  Zap,
};
