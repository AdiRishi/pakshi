// @vitest-environment jsdom
import "@repo/ui/test-setup";
import { locks } from "node:worker_threads";

import type { Json } from "@repo/definition/wire";
import { fireEvent, render, screen } from "@testing-library/react";
import { createElement } from "react";
import { afterEach, expect, it, vi } from "vitest";

import type { Answer } from "../../src/api.ts";
import { App } from "../../src/app.tsx";
import { startTranslations } from "../../src/i18n/index.ts";
import { gapsIn, reachOf } from "../../src/settings/delivery/coverage.ts";

const rodrigues = {
  id: "rodrigues",
  name: "Rodrigues",
  countries: ["MU"],
  regions: [],
  postcodes: ["R"],
  revision: 1,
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

it("says that a delivery to a whole country reaches its zones too, unless it leaves them out", () => {
  const reach = (delivery: Parameters<typeof reachOf>[0]) =>
    reachOf(delivery, rodrigues, [rodrigues]);
  expect(reach({ ...drivers, notTo: [] })).toBe("around");
  expect(reach(drivers)).toBe("left_out");
  expect(reach(boat)).toBe("named");
  expect(reach({ ...boat, goesTo: ["RE"] })).toBeNull();
  expect(reach(pickup)).toBeNull();
});

const member = {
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
} satisfies Answer<"staff.me">;
const hidden = { $money: null };
/** What the Runtime answers somebody who changes settings and sees no amounts. */
const answers = new Map<string, Json>(
  Object.entries({
    "staff.me": member,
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

async function openStudio(path: string, answer: (call: string, input: Json) => Response) {
  Object.assign(navigator, { locks });
  window.scrollTo = () => {};
  await startTranslations();
  vi.stubGlobal("fetch", async (_: string, init: RequestInit) => {
    if (typeof init.body !== "string") throw new Error("Expected a staff call");
    const { call, input }: { call: string; input: Json } = JSON.parse(init.body);
    return answer(call, input);
  });
  history.replaceState(null, "", `/studio/${path}`);
  render(createElement(App));
}
const known = (call: string) => Response.json({ ok: answers.get(call) ?? [] });

it("shows deliveries without their amounts to a role that may not see them, and lets nobody overwrite those", async () => {
  await openStudio("settings/delivery", known);
  const method = await screen.findByRole("link", { name: "Our drivers" }, { timeout: 4000 });
  method.click();
  await screen.findByText("Your role doesn't show amounts");
  expect(screen.queryByRole("textbox", { name: "Price" })).toBeNull();
});

it("keeps what somebody typed when a colleague saved first, and saves it over what they then saw", async () => {
  const rupees = (cents: number) => ({ $money: [cents, "MUR"] });
  const post = {
    id: "drivers",
    name: { "en-GB": "Our drivers" },
    help: {},
    collects: false,
    goesTo: ["MU"],
    notTo: [],
    location: null,
    carrier: null,
    price: { by: "order", price: rupees(15_000) },
    freeFrom: rupees(200_000),
    notFor: [],
    revision: 1,
  };
  let stored: Json = post;
  const saved: Json[] = [];
  await openStudio("settings/delivery/drivers", (call, input) => {
    if (call === "staff.me") {
      const me = { ...member, permissions: ["settings.edit", "payments.read"] };
      return Response.json({ ok: me });
    }
    if (call === "shop.deliveries") return Response.json({ ok: [stored] });
    if (call !== "shop.save_delivery") return known(call);
    saved.push(input);
    if (saved.length > 1) return Response.json({ ok: input });
    stored = { ...post, freeFrom: rupees(100_000), revision: 2 };
    return Response.json({ refused: { code: "condition", message: "Changed." } });
  });
  const name = await screen.findByRole("textbox", { name: "Name" }, { timeout: 4000 });
  fireEvent.focus(name);
  fireEvent.input(name, { target: { value: "Our vans" } });
  fireEvent.blur(name);
  fireEvent.click(await screen.findByRole("button", { name: "Save" }));
  await screen.findByText(/Somebody changed or deleted this while you had it open/u);
  await screen.findByDisplayValue("MUR 1,000.00");
  expect(name).toHaveProperty("value", "Our vans");

  fireEvent.click(await screen.findByRole("button", { name: "Save" }));
  await vi.waitFor(() => expect(saved).toHaveLength(2));
  expect(saved).toMatchObject([
    { revision: 1, freeFrom: rupees(200_000) },
    { revision: 2, freeFrom: rupees(100_000), name: { "en-GB": "Our vans" } },
  ]);
});
