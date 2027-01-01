import { english, UiProvider, useFormat } from "@repo/ui";
import { act, render, screen } from "@testing-library/react";
import { afterEach, expect, test, vi } from "vitest";

import { loadPlaceForm } from "./show.tsx";

afterEach(() => {
  vi.useRealTimers();
});

const Moment = ({ at }: { at: string }) => <p>{useFormat().moment(Date.parse(at))}</p>;

function read(now: string, at: string) {
  vi.useFakeTimers({ toFake: ["Date"], now: Date.parse(now) });
  render(
    <UiProvider
      language="en-GB"
      timeZone="Europe/London"
      texts={english}
      explain={({ message }) => message}
      loadPlaceForm={loadPlaceForm}
    >
      <Moment at={at} />
    </UiProvider>,
  );
  return screen.getByRole("paragraph").textContent;
}

test("the day before is yesterday, also when it had 25 hours", () => {
  // The clocks went back on 25 October 2026.
  expect(read("2026-10-25T23:30:00Z", "2026-10-24T11:00:00Z")).toBe("Yesterday, 12:00");
});

test("the day after tomorrow isn't tomorrow when a day has 23 hours", () => {
  // The clocks go forward on 29 March 2026.
  expect(read("2026-03-28T23:30:00Z", "2026-03-30T11:00:00Z")).toBe("Mon 30 Mar, 12:00");
});

test("an open page updates its calendar year when it resumes after midnight", () => {
  expect(read("2030-12-31T23:58Z", "2031-01-05T09:00Z")).toContain("2031");
  vi.setSystemTime(new Date("2031-01-01T00:03Z"));
  act(() => {
    window.dispatchEvent(new Event("pageshow"));
  });
  expect(screen.getByRole("paragraph").textContent).toBe("Sun 5 Jan, 09:00");
});
