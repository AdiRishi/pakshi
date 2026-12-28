// @vitest-environment jsdom
import "@repo/ui/test-setup";
import { locks } from "node:worker_threads";

import { fireEvent, render, screen } from "@testing-library/react";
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
  const problem = await screen.findByRole("alert");
  expect(problem.textContent).toMatch(/The timetable is being changed.*You still see the data/u);
  expect(screen.getByText("Asha")).toBeTruthy();
});
