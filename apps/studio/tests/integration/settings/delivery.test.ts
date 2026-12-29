import { fireEvent, screen } from "@testing-library/react";
import { expect, it, vi } from "vitest";

import type { Answer } from "../../../src/api.ts";
import { member, renderStudio, site } from "../studio.tsx";

type Delivery = Answer<"shop.save_delivery">;
const hidden = { $money: null };
const owner = { ...member, permissions: ["settings.edit", "payments.read"] };
const rupees = (cents: number) => ({ $money: [cents, "MUR"] as const });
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
} satisfies Delivery;

const settings = {
  ...site,
  timeZone: "Indian/Mauritius",
  shop: { currency: "MUR", deliverTo: ["MU"], hasCouriers: false },
} satisfies Answer<"studio.open">;

function known(call: string, countries = ["MU"]) {
  switch (call) {
    case "staff.me":
      return Response.json({ ok: owner });
    case "studio.open":
      return Response.json({
        ok: { ...settings, shop: { ...settings.shop, deliverTo: countries } },
      });
    case "pricing.markets":
      return Response.json({
        ok: [
          { id: "default", name: "MUR", currency: "MUR", countries, revision: 0 },
        ] satisfies Answer<"pricing.markets">,
      });
    default:
      return Response.json({ ok: [] });
  }
}

it("allows staff who cannot see amounts to list a delivery method without editing it", async () => {
  renderStudio("settings/delivery", ({ call }) => {
    if (call === "staff.me")
      return Response.json({ ok: { ...member, permissions: ["settings.edit"] } });
    if (call === "shop.deliveries")
      return Response.json({
        ok: [{ ...post, price: { by: "order", price: hidden }, freeFrom: hidden }],
      });
    return known(call);
  });
  const method = await screen.findByRole("link", { name: "Our drivers" }, { timeout: 4000 });
  fireEvent.click(method);
  await screen.findByText(/role doesn't show amounts/u);
  expect(screen.queryByRole("textbox", { name: "Price" })).toBeNull();
  expect(screen.queryByRole("button", { name: "Save" })).toBeNull();
});

const press = async (name: string) =>
  fireEvent.click(await screen.findByRole("button", { name }, { timeout: 4000 }));
async function type(label: string, value: string) {
  const field = await screen.findByRole("textbox", { name: label }, { timeout: 4000 });
  fireEvent.focus(field);
  fireEvent.input(field, { target: { value } });
  fireEvent.blur(field);
  return field;
}

it("updates the same delivery method after its first save loses the reply", async () => {
  const methods = new Map<string, Delivery>();
  renderStudio("settings/delivery/new", ({ call, input }) => {
    if (call === "shop.deliveries") return Response.json({ ok: [...methods.values()] });
    if (call !== "shop.save_delivery") return known(call);
    const previous = methods.get(input.id);
    if (input.revision !== (previous?.revision ?? 0))
      return Response.json({ refused: { code: "condition", message: "Changed." } });
    const saved = { ...input, revision: input.revision + 1 };
    methods.set(input.id, saved);
    if (!previous) throw new TypeError("Failed to fetch");
    return Response.json({ ok: saved });
  });
  await type("Name", "Our drivers");
  await type("Price", "150");
  await type("Free from", "1000");
  await press("Save");
  await vi.waitFor(() =>
    expect([...methods.values()]).toMatchObject([
      { revision: 1, price: { price: rupees(15_000) }, freeFrom: rupees(100_000) },
    ]),
  );

  await type("Price", "175");
  await type("Free from", "");
  await press("Save");
  await screen.findByText(/Your first save was stored/u);
  await press("Save");
  await screen.findByRole("link", { name: "Our drivers" });
  expect([...methods.values()]).toMatchObject([
    {
      revision: 2,
      name: { "en-GB": "Our drivers" },
      price: { by: "order", price: rupees(17_500) },
      freeFrom: null,
    },
  ]);
});

it("warns that removing the current VAT rate will restore the previous rate", async () => {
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
  renderStudio("settings/tax/MU/rate", ({ call }) => {
    return call === "taxes.places" ? Response.json({ ok: answer }) : known(call);
  });
  await press("Take away: VAT 14%");
  const dialog = await screen.findByRole("alertdialog");
  expect(dialog.textContent).toMatch(/rate before/u);
  expect(dialog.textContent).not.toContain("Pakshi");
});

it("keeps a new delivery name and a colleague's revised free shipping threshold", async () => {
  let stored: Delivery = post;
  renderStudio("settings/delivery/drivers", ({ call, input }) => {
    if (call === "shop.deliveries") return Response.json({ ok: [stored] });
    if (call !== "shop.save_delivery") return known(call);
    if (input.id !== stored.id || input.revision !== stored.revision)
      return Response.json({ refused: { code: "condition", message: "Changed." } });
    stored = { ...input, revision: input.revision + 1 };
    return Response.json({ ok: stored });
  });
  const name = await type("Name", "Our vans");
  stored = { ...post, freeFrom: rupees(100_000), revision: 2 };
  await press("Save");
  await screen.findByDisplayValue("MUR 1,000.00");
  expect(name).toHaveProperty("value", "Our vans");
  expect(stored.name).toEqual({ "en-GB": "Our drivers" });

  await press("Save");
  await screen.findByRole("link", { name: "Our vans" });
  expect(stored).toMatchObject({
    revision: 3,
    freeFrom: rupees(100_000),
    name: { "en-GB": "Our vans" },
  });
});

function editZone(countries: string[]) {
  let zone: Answer<"shop.save_zone"> = {
    id: "central",
    revision: 1,
    name: "Central",
    countries: ["FR"],
    regions: [],
    postcodes: ["75", "92"],
  };
  renderStudio("settings/delivery/zones/central", ({ call, input }) => {
    if (call === "shop.zones") return Response.json({ ok: [zone] });
    if (call !== "shop.save_zone") return known(call, countries);
    zone = { ...input, revision: input.revision + 1 };
    return Response.json({ ok: zone });
  });
  return () => zone;
}

it("leaves French postcode prefixes out of a zone moved to Germany", async () => {
  const zone = editZone(["FR", "DE"]);
  await screen.findByDisplayValue(/75/u, {}, { timeout: 4000 });
  fireEvent.click(screen.getByRole("checkbox", { name: "Germany" }));
  fireEvent.click(screen.getByRole("checkbox", { name: "France" }));
  await press("Save");
  await vi.waitFor(() => expect(zone().revision).toBe(2));
  expect(zone()).toMatchObject({ countries: ["DE"], regions: [], postcodes: [] });
});

it("requires a new country for a zone whose only destination was removed", async () => {
  const zone = editZone(["DE"]);
  await type("Name", "New area");
  await press("Save");
  const remaining = await screen.findByRole("checkbox", { name: "Germany", checked: false });
  expect(zone().revision).toBe(1);
  fireEvent.click(remaining);
  await press("Save");
  await vi.waitFor(() =>
    expect(zone()).toMatchObject({
      name: "New area",
      countries: ["DE"],
      postcodes: [],
    }),
  );
});

it("lets staff choose the only remaining delivery destination without changing its prices", async () => {
  let stored: Delivery = { ...post, goesTo: ["FR"] };
  renderStudio("settings/delivery/drivers", ({ call, input }) => {
    if (call === "shop.deliveries") return Response.json({ ok: [stored] });
    if (call !== "shop.save_delivery") return known(call);
    stored = { ...input, revision: 2 };
    return Response.json({ ok: stored });
  });
  const remaining = await screen.findByRole(
    "checkbox",
    { name: "Mauritius", checked: false },
    { timeout: 4000 },
  );
  fireEvent.click(remaining);
  await press("Save");
  await vi.waitFor(() =>
    expect(stored).toMatchObject({
      goesTo: ["MU"],
      price: { by: "order", price: rupees(15_000) },
      freeFrom: rupees(200_000),
    }),
  );
});
