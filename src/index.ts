/**
 * react-schedule-kit — a plug-and-play calendar / scheduling feature for React.
 *
 * Quick start:
 *   import { Calendar, configureCalendarApi } from "react-schedule-kit";
 *   import "react-schedule-kit/styles.css";
 *   configureCalendarApi({ baseURL: "https://api.myapp.com" });
 *   <Calendar />
 *
 * See README for the Tailwind preset, design tokens, customization, and the
 * portable FastAPI backend.
 */

// ── Configuration ──
export { configureCalendarApi } from "./api/client";
export type { CalendarApiOptions } from "./api/client";

// ── Main component (full calendar page: schedule + agenda + today + composer) ──
export { default as Calendar, CalendarPage } from "./pages/CalendarPage";

// ── Sub-views (compose your own layout) ──
export { ScheduleView } from "./components/calendar/ScheduleView";
export type { ScheduleMode } from "./components/calendar/ScheduleView";
export { AgendaView } from "./components/calendar/AgendaView";
export { TodayPanel } from "./components/calendar/TodayPanel";
export { EventComposer } from "./components/calendar/EventComposer";
export type { EventComposerInitial } from "./components/calendar/EventComposer";
export { QuickActionMenu } from "./components/calendar/QuickActionMenu";
export { SuggestionsDrawer } from "./components/calendar/SuggestionsDrawer";
export { EntityLinker } from "./components/calendar/EntityLinker";
export { EventEntityBadge } from "./components/calendar/EventEntityBadge";

// ── Hooks + types (data layer) ──
export * from "./api/queries/useCalendar";
