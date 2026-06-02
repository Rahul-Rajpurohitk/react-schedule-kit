import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import api from "../client";

export interface ActivityEvent {
  id: string;
  event_category: string;
  event_type: string;
  title: string;
  description?: string | null;
  metadata?: Record<string, unknown> | null;
  related_entity_type?: string | null;
  related_entity_id?: string | null;
  occurred_at: string;
  is_backfilled: boolean;
}

export interface CalendarStats {
  by_category: Record<string, number>;
  total: number;
}

export function useCalendarEvents(params: {
  start: string;
  end: string;
  category?: string | null;
  enabled?: boolean;
}) {
  return useQuery({
    queryKey: ["calendar", "events", params.start, params.end, params.category],
    queryFn: async () => {
      const { data } = await api.get<{ events: ActivityEvent[]; count: number }>(
        "/calendar/events",
        {
          params: {
            start: params.start,
            end: params.end,
            ...(params.category ? { category: params.category } : {}),
          },
        }
      );
      return data;
    },
    staleTime: 30_000,
    enabled: params.enabled !== false,
  });
}

export function useCalendarStats(params: {
  start: string;
  end: string;
  enabled?: boolean;
}) {
  return useQuery({
    queryKey: ["calendar", "stats", params.start, params.end],
    queryFn: async () => {
      const { data } = await api.get<CalendarStats>("/calendar/stats", {
        params: { start: params.start, end: params.end },
      });
      return data;
    },
    staleTime: 30_000,
    enabled: params.enabled !== false,
  });
}

export function useRecentActivity(params?: {
  limit?: number;
  category?: string | null;
}) {
  return useQuery({
    queryKey: ["calendar", "recent", params?.limit, params?.category],
    queryFn: async () => {
      const { data } = await api.get<{ events: ActivityEvent[] }>(
        "/calendar/recent",
        {
          params: {
            limit: params?.limit ?? 20,
            ...(params?.category ? { category: params.category } : {}),
          },
        }
      );
      return data;
    },
    staleTime: 15_000,
  });
}

// ── Month grid (point-weighted, server-aggregated, feature-aware) ─────

export interface MonthDayCell {
  date: string;                        // ISO YYYY-MM-DD
  score: number;                       // weighted total
  event_count: number;
  by_category: Record<string, number>;
  by_feature: Record<string, number>;     // NEW — feature.code → count
  by_domain: Record<string, number>;      // NEW — domain.code → count
  top_events: Array<{
    title: string;
    category: string;
    event_type: string;
    weight: number;
    occurred_at: string;
    feature_code?: string | null;          // NEW
    domain_code?: string | null;           // NEW
    related_entity_type?: string | null;
    related_entity_id?: string | null;
  }>;
}

export interface MonthStats {
  year: number;
  month: number;
  month_total: number;
  month_by_category: Record<string, number>;
  month_by_feature: Record<string, number>;       // NEW
  month_by_domain: Record<string, number>;        // NEW
  month_score_by_feature: Record<string, number>; // NEW
  top_features: Array<{ code: string; score: number }>;  // NEW
  feature_streams: Record<string, number[]>;      // NEW — per-feature week sparkline
  week_count: number;                              // NEW
  peak_day: string | null;
  peak_score: number;
  active_days: number;
  days: MonthDayCell[];
}

export function useMonthStats(year: number, month: number) {
  return useQuery({
    queryKey: ["calendar", "month-stats", year, month],
    queryFn: async () => {
      const { data } = await api.get<MonthStats>("/calendar/month-stats", {
        params: { year, month },
      });
      return data;
    },
    staleTime: 30_000,
  });
}

// ── Feature catalog (taxonomy: domains + features) ───────────────────

export interface CalendarDomain {
  code: string;
  label: string;
  icon: string;          // lucide-react icon name (resolve client-side)
  accent: string;        // tailwind color base — emerald, sky, etc.
  description: string;
}

export interface CalendarFeature {
  code: string;
  domain: string;
  label: string;
  icon: string;
  color: string;
  weight: number;
  deep_link: string;
  description: string;
}

export function useCalendarFeatures() {
  return useQuery({
    queryKey: ["calendar", "features"],
    queryFn: async () => {
      const { data } = await api.get<{
        domains: CalendarDomain[];
        features: CalendarFeature[];
      }>("/calendar/features");
      return data;
    },
    staleTime: 10 * 60_000,  // taxonomy is static
  });
}

export interface DayDetailEvent extends ActivityEvent {
  weight: number;
  feature_code: string | null;
  feature_label: string | null;
  feature_icon: string | null;
  feature_color: string | null;
  domain_code: string | null;
  entity_label: string | null;
  deep_link: string | null;
}

export interface DayDetail {
  date: string;
  score: number;
  event_count: number;
  by_category: Record<string, number>;
  by_feature: Record<string, number>;
  by_domain: Record<string, number>;
  hour_histogram: number[]; // length 24
  events: DayDetailEvent[];
}

export function useDayDetail(date: string | null) {
  return useQuery({
    queryKey: ["calendar", "day", date],
    queryFn: async () => {
      const { data } = await api.get<DayDetail>("/calendar/day", {
        params: { date },
      });
      return data;
    },
    enabled: !!date,
    staleTime: 30_000,
  });
}

// ── Streak ─────────────────────────────────────────────────────────

export interface StreakInfo {
  current: number;
  longest: number;
  active_days: number;
  window_days: number;
}

export function useStreak(windowDays: number = 90) {
  return useQuery({
    queryKey: ["calendar", "streak", windowDays],
    queryFn: async () => {
      const { data } = await api.get<StreakInfo>("/calendar/streak", {
        params: { days: windowDays },
      });
      return data;
    },
    staleTime: 60_000,
  });
}

// ── Month-over-month comparison ───────────────────────────────────

export interface FeatureDelta {
  current: number;
  previous: number;
  delta_abs: number;
  delta_pct: number | null;
}

export interface MonthCompare {
  year: number;
  month: number;
  prev_year: number;
  prev_month: number;
  current_total: number;
  previous_total: number;
  features: Record<string, FeatureDelta>;
}

export function useMonthCompare(year: number, month: number) {
  return useQuery({
    queryKey: ["calendar", "compare", year, month],
    queryFn: async () => {
      const { data } = await api.get<MonthCompare>("/calendar/compare-months", {
        params: { year, month },
      });
      return data;
    },
    staleTime: 60_000,
  });
}

// ─────────────────────────────────────────────────────────────────────
// SCHEDULED EVENTS — forward-looking calendar layer.
//
// Backed by /calendar/scheduled (CRUD) + /calendar/agenda + /calendar/upcoming
// + /calendar/auto-suggestions + /calendar/export.ics.
// ─────────────────────────────────────────────────────────────────────

export type CalendarEventType =
  | "interview"
  | "follow_up"
  | "deadline"
  | "deep_work"
  | "intro_call"
  | "prep"
  | "networking"
  | "reminder"
  | "custom";

export type CalendarEventStatus =
  | "scheduled"
  | "completed"
  | "cancelled"
  | "no_show"
  | "rescheduled";

export type CalendarEventPriority = "low" | "normal" | "high" | "critical";

export type CalendarEventSource = "manual" | "suggestion" | "auto" | "imported";

export interface CalendarScheduledEvent {
  id: string;
  event_type: CalendarEventType;
  event_type_label: string;
  title: string;
  description?: string | null;
  start_at: string;
  end_at?: string | null;
  all_day: boolean;
  timezone: string;
  location?: string | null;
  video_link?: string | null;
  status: CalendarEventStatus;
  priority: CalendarEventPriority;
  color: string;
  job_id?: string | null;
  contact_id?: string | null;
  application_id?: string | null;
  company_id?: string | null;
  reminder_minutes?: number | null;
  recurrence_rule?: string | null;
  source: CalendarEventSource;
  meta: Record<string, unknown>;
  completed_at?: string | null;
  created_at: string;
  updated_at: string;
  // Server-hydrated entity context (job / contact / company link).
  // null when the event isn't associated with any of the four FKs.
  entity_type?: "job" | "contact" | "company" | null;
  entity_label?: string | null;
  entity_link?: string | null;
}

export interface LinkSearchResult {
  id: string;
  type: "job" | "contact" | "company";
  label: string;
  sub: string;
  email?: string | null;
  score?: number | null;
  deep_link: string;
}

export function useLinkSearch(opts: {
  type: "job" | "contact" | "company";
  q: string;
  enabled?: boolean;
}) {
  return useQuery({
    queryKey: ["calendar", "link-search", opts.type, opts.q],
    queryFn: async () => {
      const { data } = await api.get<{ results: LinkSearchResult[] }>(
        "/calendar/link-search",
        { params: { type: opts.type, q: opts.q, limit: 12 } },
      );
      return data;
    },
    enabled: opts.enabled !== false,
    staleTime: 30_000,
  });
}

export interface ScheduledListResponse {
  events: CalendarScheduledEvent[];
  by_date: Record<string, CalendarScheduledEvent[]>;
  by_type: Record<string, number>;
  window_start: string;
  window_end: string;
  total: number;
}

export interface AgendaResponse {
  now: string;
  active_now: CalendarScheduledEvent[];
  overdue: CalendarScheduledEvent[];
  today: CalendarScheduledEvent[];
  tomorrow: CalendarScheduledEvent[];
  this_week: CalendarScheduledEvent[];
  next_week: CalendarScheduledEvent[];
  counts: {
    active_now: number;
    overdue: number;
    today: number;
    tomorrow: number;
    this_week: number;
    next_week: number;
    total: number;
  };
}

export interface UpcomingResponse {
  events: CalendarScheduledEvent[];
  by_type: Record<string, number>;
  by_priority: Record<string, number>;
  horizon_days: number;
  horizon_at: string;
  total: number;
}

export interface CalendarSuggestion {
  kind: string;
  title: string;
  rationale: string;
  suggested_start: string;
  suggested_end?: string | null;
  event_type: CalendarEventType;
  priority: CalendarEventPriority;
  job_id?: string | null;
  contact_id?: string | null;
  application_id?: string | null;
  company_id?: string | null;
  meta: Record<string, unknown>;
  entity_type?: "job" | "contact" | "company" | null;
  entity_label?: string | null;
  entity_link?: string | null;
}

export interface SuggestionsResponse {
  suggestions: CalendarSuggestion[];
  count: number;
  by_kind?: Record<string, number>;
  generated_at: string;
}

export function useScheduledEvents(params: {
  start?: string;
  end?: string;
  event_type?: string;
  status?: string;
  job_id?: string;
  contact_id?: string;
  company_id?: string;
  application_id?: string;
  enabled?: boolean;
}) {
  return useQuery({
    queryKey: [
      "calendar",
      "scheduled",
      params.start,
      params.end,
      params.event_type,
      params.status,
      params.job_id,
      params.contact_id,
      params.company_id,
      params.application_id,
    ],
    queryFn: async () => {
      const { data } = await api.get<ScheduledListResponse>("/calendar/scheduled", {
        params: {
          ...(params.start ? { start: params.start } : {}),
          ...(params.end ? { end: params.end } : {}),
          ...(params.event_type ? { event_type: params.event_type } : {}),
          ...(params.status ? { status: params.status } : {}),
          ...(params.job_id ? { job_id: params.job_id } : {}),
          ...(params.contact_id ? { contact_id: params.contact_id } : {}),
          ...(params.company_id ? { company_id: params.company_id } : {}),
          ...(params.application_id ? { application_id: params.application_id } : {}),
        },
      });
      return data;
    },
    staleTime: 15_000,
    enabled: params.enabled !== false,
  });
}

export function useAgenda() {
  return useQuery({
    queryKey: ["calendar", "agenda"],
    queryFn: async () => {
      const { data } = await api.get<AgendaResponse>("/calendar/agenda");
      return data;
    },
    staleTime: 15_000,
    refetchInterval: 60_000,
  });
}

export function useUpcoming(days: number = 7) {
  return useQuery({
    queryKey: ["calendar", "upcoming", days],
    queryFn: async () => {
      const { data } = await api.get<UpcomingResponse>("/calendar/upcoming", {
        params: { days },
      });
      return data;
    },
    staleTime: 30_000,
  });
}

export function useAutoSuggestions(enabled: boolean = true) {
  return useQuery({
    queryKey: ["calendar", "auto-suggestions"],
    queryFn: async () => {
      const { data } = await api.get<SuggestionsResponse>("/calendar/auto-suggestions");
      return data;
    },
    staleTime: 60_000,
    enabled,
  });
}

// ── Mutations ────────────────────────────────────────────────────────

export interface CreateEventPayload {
  event_type: CalendarEventType;
  title: string;
  description?: string;
  start_at: string;
  end_at?: string;
  all_day?: boolean;
  timezone?: string;
  location?: string;
  video_link?: string;
  priority?: CalendarEventPriority;
  color?: string;
  job_id?: string;
  contact_id?: string;
  application_id?: string;
  company_id?: string;
  reminder_minutes?: number;
  recurrence_rule?: string;
  source?: CalendarEventSource;
  meta?: Record<string, unknown>;
}

export type UpdateEventPayload = Partial<CreateEventPayload> & {
  status?: CalendarEventStatus;
};

function invalidateCalendar(qc: ReturnType<typeof useQueryClient>) {
  qc.invalidateQueries({ queryKey: ["calendar", "scheduled"] });
  qc.invalidateQueries({ queryKey: ["calendar", "agenda"] });
  qc.invalidateQueries({ queryKey: ["calendar", "upcoming"] });
  qc.invalidateQueries({ queryKey: ["calendar", "auto-suggestions"] });
}

export function useCreateEvent() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (payload: CreateEventPayload) => {
      const { data } = await api.post<CalendarScheduledEvent>(
        "/calendar/scheduled",
        payload,
      );
      return data;
    },
    onSuccess: () => invalidateCalendar(qc),
  });
}

export function useUpdateEvent() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async ({ id, ...payload }: UpdateEventPayload & { id: string }) => {
      const { data } = await api.patch<CalendarScheduledEvent>(
        `/calendar/scheduled/${id}`,
        payload,
      );
      return data;
    },
    onSuccess: () => invalidateCalendar(qc),
  });
}

export function useDeleteEvent() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (id: string) => {
      await api.delete(`/calendar/scheduled/${id}`);
      return { id };
    },
    onSuccess: () => invalidateCalendar(qc),
  });
}

export function useCompleteEvent() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (id: string) => {
      const { data } = await api.post<{ ok: boolean; id: string }>(
        `/calendar/scheduled/${id}/complete`,
      );
      return data;
    },
    onSuccess: () => invalidateCalendar(qc),
  });
}

/** Build the iCal export URL — open in a new tab to download. */
export function calendarIcsExportUrl(opts?: { daysPast?: number; daysFuture?: number }): string {
  const p = new URLSearchParams();
  if (opts?.daysPast != null) p.set("days_past", String(opts.daysPast));
  if (opts?.daysFuture != null) p.set("days_future", String(opts.daysFuture));
  // Resolve relative to the configured api base so the link works in
  // dev (vite proxy) AND production (deployed API host).
  const base = (api.defaults.baseURL ?? "").replace(/\/$/, "");
  const qs = p.toString();
  return `${base}/calendar/export.ics${qs ? `?${qs}` : ""}`;
}
