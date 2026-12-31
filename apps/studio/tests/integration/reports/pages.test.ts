import { fireEvent, screen, within } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";

import type { Answer } from "../../../src/api.ts";
import { member, renderStudio, site } from "../studio.tsx";

const school: Answer<"studio.open"> = {
  ...site,
  name: "Music school",
  address: "https://music.example.test",
  timeZone: "Asia/Kolkata",
  shop: null,
  reports: [
    {
      name: "hours",
      label: "Hours taught",
      help: null,
      needs: [],
      columns: { teacher: { kind: "text" }, hours: { kind: "number" } },
    },
  ],
};

afterEach(() => {
  vi.useRealTimers();
  window.dispatchEvent(new Event("online"));
});

function open(path: string, call: "reports.run" | "visits.look", ...answers: object[]) {
  renderStudio(path, (asked) => {
    if (asked.call === "staff.me") return Response.json({ ok: member });
    if (asked.call === "studio.open") return Response.json({ ok: school });
    return Response.json(asked.call === call ? answers.shift() : { ok: [] });
  });
}

it("shows a week with a missing day as incomplete, without a comparison", async () => {
  const day = (date: string, visits: number | null) => ({
    day: date,
    visits,
    views: visits,
    before: null,
  });
  const week: Answer<"visits.look"> = {
    status: "partial",
    stale: false,
    timeZone: "Asia/Kolkata",
    mixedTimeZones: false,
    latestAt: Date.parse("2026-12-28T03:00:00Z"),
    refreshedAt: Date.parse("2026-12-28T03:05:00Z"),
    first: "2026-12-25",
    last: "2026-12-27",
    now: { views: 9, visits: 4 },
    before: null,
    points: [day("2026-12-25", 4), day("2026-12-26", null), day("2026-12-27", 0)],
    pages: [{ name: "/", count: 9 }],
    websites: [{ name: "news.example", count: 1 }],
    countries: [{ name: "IN", count: 4 }],
    direct: 3,
    unknownCountry: 0,
  };
  open("visits?period=week", "visits.look", { ok: week });
  await screen.findByText(/1 of 3 days has no data/u, {}, { timeout: 4000 });
  expect(screen.getByText(/Days follow Asia\/Kolkata time/u)).toBeTruthy();
  expect(screen.queryByText(/than the time before/u)).toBeNull();
  fireEvent.click(screen.getByRole("button", { name: "Show the numbers" }));
  expect(screen.getByRole("row", { name: /26 Dec/u }).textContent).toContain("No data");
  expect(screen.getByRole("row", { name: /27 Dec/u }).textContent).toMatch(/0$/u);
});

it("keeps the last report during a failed refresh and replaces it after recovery", async () => {
  open(
    "reports/hours",
    "reports.run",
    { ok: { rows: [{ teacher: "Asha", hours: 12 }], isCut: false, titles: [] } },
    { refused: { code: "condition", message: "The timetable is being changed." } },
    { ok: { rows: [{ teacher: "Ravi", hours: 7 }], isCut: false, titles: [] } },
  );
  await screen.findByText("Asha", {}, { timeout: 4000 });
  fireEvent.click(screen.getByRole("button", { name: "Refresh" }));
  const problem = await within(screen.getByRole("main")).findByRole("alert");
  expect(problem.textContent).toMatch(/The timetable is being changed.*You still see the data/u);
  expect(screen.getByText("Asha")).toBeTruthy();
  fireEvent.click(screen.getByRole("button", { name: "Refresh" }));
  await screen.findByText("Ravi");
  expect(screen.queryByText("Asha")).toBeNull();
  expect(within(screen.getByRole("main")).queryByRole("alert")).toBeNull();
});

const read = Date.parse("2026-12-28T06:00:00Z");
const today: Answer<"visits.look"> = {
  status: "partial",
  stale: false,
  timeZone: "Asia/Kolkata",
  mixedTimeZones: false,
  latestAt: read,
  refreshedAt: read,
  first: "2026-12-28",
  last: "2026-12-28",
  now: { views: 64, visits: 20 },
  before: null,
  points: [{ day: "2026-12-28", views: 64, visits: 20, before: null }],
  pages: [{ name: "/", count: 64 }],
  websites: [],
  countries: [],
  direct: 20,
  unknownCountry: 20,
};
const unread = (day: string): Answer<"visits.look"> => ({
  ...today,
  status: "unavailable",
  first: day,
  last: day,
  refreshedAt: null,
  latestAt: null,
  now: null,
  points: [],
  pages: [],
  direct: null,
  unknownCountry: null,
});

/** Reads today's visits at half past eleven at the school, and refreshes them later, when that fails. */
async function refreshVisits(at: string, day: string, failure: "unavailable" | "offline") {
  vi.useFakeTimers({ toFake: ["Date"], now: read });
  const later = Date.parse(at);
  const next = day === today.first ? { ...today, stale: true } : unread(day);
  open("visits?period=today", "visits.look", { ok: today }, { ok: next });
  await screen.findByText("64", { selector: "p" }, { timeout: 4000 });
  vi.setSystemTime(later);
  if (failure === "offline") {
    window.dispatchEvent(new Event("offline"));
    vi.stubGlobal("fetch", async () => {
      throw new TypeError("Failed to fetch");
    });
  }
  fireEvent.click(screen.getByRole("button", { name: "Refresh" }));
}

it.each(["unavailable", "offline"] as const)(
  "keeps today's visits on the screen when refreshing them fails as %s",
  async (failure) => {
    await refreshVisits("2026-12-28T18:29:00Z", "2026-12-28", failure);
    await screen.findByText(/still see the data from today, 11:30/u);
    expect(screen.getByText("64", { selector: "p" })).toBeTruthy();
    expect(screen.queryByText(/still the newest report/u)).toBeNull();
  },
);

it.each(["unavailable", "offline"] as const)(
  "never shows yesterday's visits as today's when refreshing them fails as %s",
  async (failure) => {
    await refreshVisits("2026-12-28T18:30:00Z", "2026-12-29", failure);
    await screen.findByText(/couldn't be read|didn't load/u);
    expect(screen.queryByText("64", { selector: "p" })).toBeNull();
  },
);

it("drops a report when the Runtime has no matching data for the same dates", async () => {
  open("visits?period=today", "visits.look", { ok: today }, { ok: unread(today.first) });
  await screen.findByText("64", { selector: "p" }, { timeout: 4000 });
  fireEvent.click(screen.getByRole("button", { name: "Refresh" }));
  await screen.findByText(/visits couldn't be read/u);
  expect(screen.queryByText("64", { selector: "p" })).toBeNull();
});

it("keeps the January 31 payout in the comparison for February", async () => {
  vi.useFakeTimers({ toFake: ["Date"], now: Date.parse("2026-03-31T05:15Z") });
  const pounds = (amount: number) => ({ $money: [amount, "GBP"] as const });
  renderStudio<"staff.me" | "studio.open" | "money.payouts">(
    "payments/payouts?time=lastMonth",
    (request) => {
      if (request.call === "staff.me")
        return Response.json({ ok: { ...member, permissions: ["payments.read"] } });
      if (request.call === "studio.open") return Response.json({ ok: { ...site, payments: true } });
      if (request.call !== "money.payouts") return Response.json({ ok: [] });
      const january = request.input.steps[0] === Date.parse("2026-01-01");
      const at = Date.parse(january ? "2026-01-31" : "2026-02-28");
      const received = pounds(january ? 5570 : 3800);
      const fees = pounds(170);
      const payouts: Answer<"money.payouts"> = [
        {
          currency: "GBP",
          received,
          fees,
          missing: pounds(0),
          count: 1,
          unchecked: 1,
          latest: [
            {
              id: "one",
              reference: "PAYOUT-1",
              provider: "pretend",
              state: "reported",
              failedAt: null,
              at,
              received,
              fees,
              payments: 1,
            },
          ],
          overTime: request.input.steps.map((day) => (day === at ? received : pounds(0))),
        },
      ];
      return Response.json({ ok: payouts });
    },
  );
  fireEvent.click(
    await screen.findByRole("button", { name: "Show the numbers" }, { timeout: 4000 }),
  );
  const chart = within(screen.getByRole("figure"));
  const extra = await chart.findByRole("row", { name: /31 Jan.*£55\.70/u });
  expect(within(extra).getByText("No data")).toBeTruthy();
  expect(chart.getByRole("row", { name: /28 Feb.*28 Jan.*£38\.00.*£0\.00/u })).toBeTruthy();
});

it("removes scoped rows and the download when access changes during refresh", async () => {
  let permitted = true;
  renderStudio("reports/hours", ({ call }) => {
    if (call === "staff.me") return Response.json({ ok: { ...member, accessRevision: "sydney" } });
    if (call === "studio.open") return Response.json({ ok: school });
    if (call !== "reports.run") return Response.json({ ok: [] });
    return Response.json(
      permitted
        ? { ok: { rows: [{ teacher: "Sydney teacher", hours: 12 }], isCut: false, titles: [] } }
        : { refused: { code: "condition", message: "Staff access changed." } },
    );
  });
  await screen.findByText("Sydney teacher", {}, { timeout: 4000 });
  expect(screen.getByRole("button", { name: /Download/u })).toBeTruthy();
  permitted = false;
  fireEvent.click(screen.getByRole("button", { name: "Refresh" }));
  await within(screen.getByRole("main")).findByRole("alert");
  expect(screen.queryByText("Sydney teacher")).toBeNull();
  expect(screen.queryByRole("button", { name: /Download/u })).toBeNull();
});
