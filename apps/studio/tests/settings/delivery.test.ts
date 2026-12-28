// @vitest-environment jsdom
import "@repo/ui/test-setup";
import { locks } from "node:worker_threads";

import type { Json } from "@repo/definition/wire";
import { render, screen } from "@testing-library/react";
import { createElement } from "react";
import { afterEach, expect, it, vi } from "vitest";

import type { Answer } from "../../src/api.ts";
import { App } from "../../src/app.tsx";
import { startTranslations } from "../../src/i18n/index.ts";
import { gapsIn } from "../../src/settings/delivery/coverage.ts";

const rodrigues = {
  id: "rodrigues",
  name: "Rodrigues",
  countries: ["MU"],
  regions: [],
  postcodes: ["R"],
};
const drivers = { collects: false, goesTo: ["MU"], notTo: ["rodrigues"] };
const boat = { collects: false, goesTo: ["rodrigues"], notTo: [] };
const pickup = { collects: true, goesTo: [], notTo: [] };

it("finds a zone that every delivery leaves out until one names it", () => {
  const gaps = (deliveries: Parameters<typeof gapsIn>[0]) =>
    gapsIn(deliveries, [rodrigues], ["MU", "RE"]);
  expect(gaps([pickup])).toMatchObject({ countries: ["MU", "RE"], partly: [], zones: [] });
  expect(gaps([drivers, pickup])).toMatchObject({ countries: ["RE"], zones: [rodrigues] });
  expect(gaps([drivers, boat])).toMatchObject({ countries: ["RE"], partly: [], zones: [] });
  expect(gaps([boat])).toMatchObject({ countries: ["RE"], partly: ["MU"], zones: [] });
});

const hidden = { $money: null };
/** What the Runtime answers somebody who changes settings and sees no amounts. */
const answers = new Map<string, Json>(
  Object.entries({
    "staff.me": {
      id: "lea",
      name: "Lea",
      email: "lea@example.test",
      role: { id: "settings", label: "Settings" },
      permissions: ["settings.edit"],
      getsEmails: false,
      language: "en",
      hasAuthenticator: true,
      isDeveloper: false,
      isLooking: false,
      mustConnect: false,
      needsAuthenticator: false,
    } satisfies Answer<"staff.me">,
    "studio.open": {
      name: "Clothing shop",
      address: "https://clothes.example.test",
      timeZone: "Indian/Mauritius",
      languages: ["en-GB"],
      collections: [],
      accounts: null,
      payments: false,
      currencies: [],
      invoices: false,
      webhooks: false,
      tax: null,
      shop: { currency: "MUR", deliverTo: ["MU"], hasCouriers: false },
      menus: [],
      reports: [],
      pages: [],
      tiles: [],
      names: {},
      menu: null,
      opensOn: null,
      replace: [],
    } satisfies Answer<"studio.open">,
    "pricing.markets": [
      { id: "default", name: "MUR", currency: "MUR", countries: ["MU"], revision: 0 },
    ] satisfies Answer<"pricing.markets">,
    "shop.zones": [],
    "stock.locations": [],
    "shop.deliveries": [
      {
        ...drivers,
        id: "drivers",
        name: { "en-GB": "Our drivers" },
        help: {},
        notTo: [],
        location: null,
        carrier: null,
        price: { by: "order", price: hidden },
        freeFrom: hidden,
        notFor: [],
      },
    ],
  }),
);

afterEach(() => {
  vi.unstubAllGlobals();
});

it("shows deliveries without their amounts to a role that may not see them, and lets nobody overwrite those", async () => {
  Object.assign(navigator, { locks });
  window.scrollTo = () => {};
  await startTranslations();
  vi.stubGlobal("fetch", async (_: string, init: RequestInit) => {
    if (typeof init.body !== "string") throw new Error("Expected a staff call");
    const { call }: { call: string } = JSON.parse(init.body);
    return Response.json({ ok: answers.get(call) ?? [] });
  });
  history.replaceState(null, "", "/studio/settings/delivery");
  render(createElement(App));
  const method = await screen.findByRole("link", { name: "Our drivers" }, { timeout: 4000 });
  method.click();
  await screen.findByText("Your role doesn't show amounts");
  expect(screen.queryByRole("textbox", { name: "Price" })).toBeNull();
});
