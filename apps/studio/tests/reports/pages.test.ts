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
