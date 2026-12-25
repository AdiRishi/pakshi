import { Calendar, Page, toast, type CalendarView } from "@repo/ui";
import { useState } from "react";

import { schoolWeek } from "../data/school.ts";
import { wait } from "../data/server.ts";
import { PageLink } from "../link.tsx";

export function CalendarPage() {
  const [events, setEvents] = useState(schoolWeek);
  const [view, setView] = useState<CalendarView>({ day: "2026-12-29", span: "week" });
  return (
    <Page title="Lessons">
      <Calendar
        label="Lessons"
        view={view}
        onView={setView}
        events={events}
        linkTo={({ id }) => <PageLink to={`/calendar/${id}`} />}
        onMove={async ({ id }, to) => {
          setEvents(events.map((event) => (event.id === id ? { ...event, ...to } : event)));
          await wait(200);
        }}
        onAdd={({ start, end }) => {
          setEvents([...events, { id: crypto.randomUUID(), title: "New lesson", start, end }]);
          toast.success("Lesson added");
        }}
      />
    </Page>
  );
}
