import { Calendar } from "@repo/ui";
import { act, fireEvent, screen, waitFor } from "@testing-library/react";
import { expect, test } from "vitest";

import { show } from "./show.tsx";

test("a refused keyboard move returns the lesson and focus to its original day", async () => {
  const reply = Promise.withResolvers<void>();
  show(
    <Calendar
      label="Lessons"
      view={{ day: "2020-12-29", span: "week" }}
      onView={() => {}}
      events={[{ id: "choir", title: "Choir", start: "2020-12-29T18:30", end: "2020-12-29T20:00" }]}
      linkTo={() => <a href="/choir">Choir</a>}
      onMove={() => reply.promise}
    />,
  );
  const lesson = (name: RegExp) => screen.getByRole("listitem", { name });
  const original = /Choir.*Tue, 29 Dec 2020.*18:30/u;
  const tomorrow = /Choir.*Wed, 30 Dec 2020.*18:30/u;
  const choir = lesson(original);
  choir.focus();
  fireEvent.keyDown(choir, { key: " " });
  fireEvent.keyDown(choir, { key: "ArrowRight" });
  await waitFor(() => expect(document.activeElement).toBe(lesson(tomorrow)));
  fireEvent.keyDown(lesson(tomorrow), { key: "Enter" });
  await act(async () => reply.reject(new Error("The room is booked")));
  await screen.findByText("The room is booked");
  await waitFor(() => expect(document.activeElement).toBe(lesson(original)));
  expect(screen.queryByRole("listitem", { name: tomorrow })).toBeNull();
});
