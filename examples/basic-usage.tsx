/**
 * Minimal end-to-end example: mount the calendar in a React app.
 *
 *   npm install react-schedule-kit react react-dom react-router-dom @tanstack/react-query
 */
import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { BrowserRouter, Routes, Route } from "react-router-dom";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";

import { Calendar, configureCalendarApi } from "react-schedule-kit";
import "react-schedule-kit/styles.css";

// 1) Point the kit at your backend (once).
configureCalendarApi({ baseURL: "/api" });

const queryClient = new QueryClient();

function App() {
  return (
    <QueryClientProvider client={queryClient}>
      <BrowserRouter>
        <Routes>
          {/* 2) Render the full calendar feature. */}
          <Route path="/calendar" element={<Calendar />} />
        </Routes>
      </BrowserRouter>
    </QueryClientProvider>
  );
}

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <App />
  </StrictMode>,
);

/*
 * Compose your own layout instead of the full page:
 *
 *   import { ScheduleView, TodayPanel, EventComposer } from "react-schedule-kit";
 *
 *   <div className="grid grid-cols-[1fr_320px] gap-4">
 *     <ScheduleView mode="week" onEditEvent={(e) => ...} />
 *     <TodayPanel onCreate={() => ...} onEdit={(e) => ...} />
 *   </div>
 */
