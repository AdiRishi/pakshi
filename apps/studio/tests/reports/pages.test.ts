// @vitest-environment jsdom
import "@repo/ui/test-setup";
import { locks } from "node:worker_threads";

import { fireEvent, render, screen, within } from "@testing-library/react";
import { createElement } from "react";
import { afterEach, beforeAll, expect, it, vi } from "vitest";

import type { Answer } from "../../src/api.ts";
import { App } from "../../src/app.tsx";
import { startTranslations } from "../../src/i18n/index.ts";

const member: Answer<"staff.me"> = {
  id: "mira",
  name: "Mira",
  email: "mira@example.test",
  role: { id: "office", label: "Office" },
  permissions: [],
  getsEmails: false,
  language: "en",
  hasAuthenticator: true,
  isDeveloper: false,
  isLooking: false,
  mustConnect: false,
  needsAuthenticator: false,
};
const site: Answer<"studio.open"> = {
  name: "Music school",
  address: "https://music.example.test",
  timeZone: "Asia/Kolkata",
  languages: ["en-GB"],
  collections: [],
  accounts: null,
  payments: false,
  currencies: [],
  invoices: false,
  webhooks: false,
  tax: null,
  shop: null,
  menus: [],
  reports: [
    {
      name: "hours",
      label: "Hours taught",
      help: null,
      needs: [],
      columns: { teacher: { kind: "text" }, hours: { kind: "number" } },
    },
  ],
  pages: [],
  tiles: [],
  names: {},
  menu: null,
  opensOn: null,
  replace: [],
};

beforeAll(async () => {
  Object.assign(navigator, { locks });
  window.scrollTo = () => {};
  await startTranslations();
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
  window.dispatchEvent(new Event("online"));
});

/** Opens a page of Studio, whose Runtime gives these answers one after another. */
function open(path: string, call: string, ...answers: object[]) {
  vi.stubGlobal("fetch", async (_: string, init: RequestInit) => {
    if (typeof init.body !== "string") throw new Error("Expected a staff call");
    const asked: { call: string } = JSON.parse(init.body);
    if (asked.call === "staff.me") return Response.json({ ok: member });
    if (asked.call === "studio.open") return Response.json({ ok: site });
    return Response.json(asked.call === call ? answers.shift() : { ok: [] });
  });
  history.replaceState(null, "", `/studio${path}`);
  render(createElement(App));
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
  open("/visits?period=week", "visits.look", { ok: week });
  await screen.findByText(/1 of 3 days has no data/u, {}, { timeout: 4000 });
  expect(screen.getByText(/Days follow Asia\/Kolkata time/u)).toBeTruthy();
  expect(screen.queryByText(/than the time before/u)).toBeNull();
  fireEvent.click(screen.getByRole("button", { name: "Show the numbers" }));
  expect(screen.getByRole("row", { name: /26 Dec/u }).textContent).toContain("No data");
  expect(screen.getByRole("row", { name: /27 Dec/u }).textContent).toMatch(/0$/u);
});

it("keeps the rows of a report on the screen when refreshing it fails, and says so", async () => {
  open(
    "/reports/hours",
    "reports.run",
    { ok: { rows: [{ teacher: "Asha", hours: 12 }], isCut: false, titles: [] } },
    { refused: { code: "condition", message: "The timetable is being changed." } },
  );
  await screen.findByText("Asha", {}, { timeout: 4000 });
  fireEvent.click(screen.getByRole("button", { name: "Refresh" }));
  const problem = await within(screen.getByRole("main")).findByRole("alert");
  expect(problem.textContent).toMatch(/The timetable is being changed.*You still see the data/u);
  expect(screen.getByText("Asha")).toBeTruthy();
});

const read = Date.parse("2026-12-28T06:00:00Z");
const today: Answer<"visits.look"> = {
  status: "partial",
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
const unread = (day: string, refreshedAt: number): Answer<"visits.look"> => ({
  ...today,
  status: "unavailable",
  first: day,
  last: day,
  refreshedAt,
  latestAt: null,
  now: null,
  points: [],
  pages: [],
  direct: 0,
  unknownCountry: 0,
});

/** Reads today's visits at half past eleven at the school, and refreshes them later, when that fails. */
async function refreshVisits(at: string, failure: "unavailable" | "offline") {
  vi.useFakeTimers({ toFake: ["Date"], now: read });
  const later = Date.parse(at);
  open(
    "/visits?period=today",
    "visits.look",
    { ok: today },
    { ok: unread(at.slice(0, 10), later) },
  );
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
    await refreshVisits("2026-12-28T07:00:00Z", failure);
    await screen.findByText(/still see the data from today, 11:30/u);
    expect(screen.getByText("64", { selector: "p" })).toBeTruthy();
    expect(screen.queryByText(/still the newest report/u)).toBeNull();
  },
);

it.each(["unavailable", "offline"] as const)(
  "never shows yesterday's visits as today's when refreshing them fails as %s",
  async (failure) => {
    await refreshVisits("2026-12-29T03:00:00Z", failure);
    await screen.findByText(/couldn't be read|didn't load/u);
    expect(screen.queryByText("64", { selector: "p" })).toBeNull();
  },
);
