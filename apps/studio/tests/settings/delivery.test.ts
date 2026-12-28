// @vitest-environment jsdom
import "@repo/ui/test-setup";
import { locks } from "node:worker_threads";

import type { Json } from "@repo/definition/wire";
import { fireEvent, render, screen, within } from "@testing-library/react";
import { createElement } from "react";
import { afterEach, expect, it, vi } from "vitest";
import * as z from "zod/mini";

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

const readMethod = (input: Json) =>
  z.looseObject({ id: z.string(), revision: z.number() }).parse(input);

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

const owner = { ...member, permissions: ["settings.edit", "payments.read"] };
const rupees = (cents: number) => ({ $money: [cents, "MUR"] });
const press = async (name: string) =>
  fireEvent.click(await screen.findByRole("button", { name }, { timeout: 4000 }));
async function type(label: string, value: string) {
  const field = await screen.findByRole("textbox", { name: label }, { timeout: 4000 });
  fireEvent.focus(field);
  fireEvent.input(field, { target: { value } });
  fireEvent.blur(field);
  return field;
}

async function expectDeliverySaved() {
  await screen.findByRole("heading", { level: 1, name: "Delivery" });
  const messages = await screen.findByRole("region", { name: "Messages" });
  await within(messages).findByText("Delivery saved");
}

it("goes on with a new delivery whose first save was stored without an answer", async () => {
  let stored: { id: string; revision: number } | undefined;
  const revisions: number[] = [];
  await openStudio("settings/delivery/new", (call, input) => {
    if (call === "staff.me") return Response.json({ ok: owner });
    if (call === "shop.deliveries") return Response.json({ ok: stored ? [stored] : [] });
    if (call !== "shop.save_delivery") return known(call);
    const method = readMethod(input);
    revisions.push(method.revision);
    if (method.revision !== (stored?.revision ?? 0))
      return Response.json({ refused: { code: "condition", message: "Changed." } });
    stored = { ...method, revision: method.revision + 1 };
    if (revisions.length === 1) throw new TypeError("Failed to fetch");
    return Response.json({ ok: stored });
  });
  await type("Name", "Our drivers");
  await type("Price", "150");
  await type("Free from", "1000");
  await press("Save");
  await vi.waitFor(() => expect(stored).toMatchObject({ revision: 1, freeFrom: rupees(100_000) }));

  await type("Price", "175");
  await type("Free from", "");
  await press("Save");
  await screen.findByText(/Your first save was stored/u);
  await press("Save");
  await expectDeliverySaved();
  expect(revisions).toEqual([0, 0, 1]);
  expect(stored).toMatchObject({
    revision: 2,
    name: { "en-GB": "Our drivers" },
    price: { by: "order", price: rupees(17_500) },
    freeFrom: null,
  });
});

it("says that the rate before goes on when somebody takes the current one away", async () => {
  const vat = (id: string, from: string, percent: number) => ({
    id,
    from,
    parts: [{ name: "VAT", percent }],
    cheaper: null,
  });
  const kind = {
    kind: null,
    title: "Most goods",
    now: vat("july", "2026-07-01", 14),
    later: [],
    earlier: [vat("january", "2026-01-01", 12)],
    pakshis: { ...vat("", "", 15), id: null, from: null },
    products: 0,
  };
  const place = { country: "MU", region: "", name: "Mauritius", taxName: "VAT", sources: [] };
  const answer = { issuer: "filao", withoutTax: [], places: [{ ...place, kinds: [kind] }] };
  await openStudio("settings/tax/MU/rate", (call) => {
    if (call === "staff.me") return Response.json({ ok: owner });
    return call === "taxes.places" ? Response.json({ ok: answer }) : known(call);
  });
  await press("Take away: VAT 14%");
  const dialog = await screen.findByRole("alertdialog");
  expect(dialog.textContent).toContain("Then the rate before it goes on.");
  expect(dialog.textContent).not.toContain("Pakshi");
});

it("keeps what somebody typed when a colleague saved first, and saves it over what they then saw", async () => {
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
    if (call === "staff.me") return Response.json({ ok: owner });
    if (call === "shop.deliveries") return Response.json({ ok: [stored] });
    if (call !== "shop.save_delivery") return known(call);
    saved.push(input);
    if (saved.length > 1) return Response.json({ ok: input });
    stored = { ...post, freeFrom: rupees(100_000), revision: 2 };
    return Response.json({ refused: { code: "condition", message: "Changed." } });
  });
  const name = await type("Name", "Our vans");
  await press("Save");
  await screen.findByText(/Somebody changed or deleted this while you had it open/u);
  await screen.findByDisplayValue("MUR 1,000.00");
  expect(name).toHaveProperty("value", "Our vans");

  await press("Save");
  await expectDeliverySaved();
  expect(saved).toMatchObject([
    { revision: 1, freeFrom: rupees(200_000) },
    { revision: 2, freeFrom: rupees(100_000), name: { "en-GB": "Our vans" } },
  ]);
});
