import { fireEvent, screen } from "@testing-library/react";
import { expect, it } from "vitest";

import type { Answer } from "../../../src/api.ts";
import { member, renderStudio, site } from "../studio.tsx";

it("warns that removing the current VAT rate will restore the previous rate", async () => {
  const vat = (id: string | null, from: string | null, percent: number) => ({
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
    pakshis: vat(null, null, 15),
    products: 0,
  };
  const place = { country: "MU", region: "", name: "Mauritius", taxName: "VAT", sources: [] };
  const answer: Answer<"taxes.places"> = {
    issuer: "filao",
    withoutTax: [],
    places: [{ ...place, kinds: [kind] }],
  };
  renderStudio("settings/tax/MU/rate", ({ call }) => {
    switch (call) {
      case "staff.me":
        return Response.json({ ok: { ...member, permissions: ["settings.edit"] } });
      case "studio.open":
        return Response.json({
          ok: {
            ...site,
            timeZone: "Indian/Mauritius",
            invoices: true,
            shop: { currency: "MUR", deliverTo: ["MU"], hasCouriers: false },
          } satisfies Answer<"studio.open">,
        });
      case "taxes.places":
        return Response.json({ ok: answer });
      default:
        return Response.json({ ok: [] });
    }
  });
  fireEvent.click(
    await screen.findByRole("button", { name: "Take away: VAT 14%" }, { timeout: 4000 }),
  );
  const dialog = await screen.findByRole("alertdialog");
  expect(dialog.textContent).toMatch(/rate before/u);
  expect(dialog.textContent).not.toContain("Pakshi");
});

const postcode = { id: "postcode", title: "Postcode Tax", state: "ready", missing: [] } as const;

/** A shop that collects tax in Germany and Brazil, with what staff last chose for each. */
function renderCalculators(chosen: Record<string, string | null>) {
  const stored = new Map(Object.entries(chosen));
  const places = ["DE", "BR"].map((country) => ({
    country,
    region: "",
    name: country === "DE" ? "Germany" : "Brazil",
    taxName: "VAT",
    sources: [],
    kinds: [
      {
        kind: null,
        title: "Most goods",
        now:
          country === "DE"
            ? { id: null, from: null, parts: [{ name: "VAT", percent: 19 }], cheaper: null }
            : null,
        later: [],
        earlier: [],
        pakshis: null,
        products: 1,
      },
    ],
  }));
  renderStudio<
    "staff.me" | "studio.open" | "taxes.places" | "taxes.providers" | "taxes.set_provider"
  >("settings/tax", (request) => {
    switch (request.call) {
      case "staff.me":
        return Response.json({ ok: { ...member, permissions: ["settings.edit"] } });
      case "studio.open":
        return Response.json({ ok: site });
      case "taxes.places":
        return Response.json({
          ok: { issuer: "tea", withoutTax: [], places } satisfies Answer<"taxes.places">,
        });
      case "taxes.providers":
        return Response.json({
          ok: {
            providers: [postcode],
            countries: [...stored].map(([country, provider]) => ({
              country,
              provider,
              registered: true,
            })),
          } satisfies Answer<"taxes.providers">,
        });
      case "taxes.set_provider": {
        const { country, provider, expected } = request.input;
        if (stored.get(country) !== expected)
          return Response.json({
            refused: { code: "condition", message: "The calculator changed." },
          });
        stored.set(country, provider);
        return Response.json({ ok: null });
      }
      default:
        return Response.json({ ok: [] });
    }
  });
  return stored;
}

const press = async (name: string) =>
  fireEvent.click(await screen.findByRole("button", { name }, { timeout: 4000 }));

it("shows a colleague's newer calculator before staff replace it", async () => {
  const stored = renderCalculators({ DE: null, BR: null });
  await press("Change: Germany");
  fireEvent.click(await screen.findByRole("radio", { name: /^Postcode Tax/u }));
  stored.set("DE", "gone");
  await press("Save");
  await screen.findByText("The calculator changed.");
  await screen.findByText("Removed calculator (gone)", { ignore: "[data-end]" });
  expect(stored.get("DE")).toBe("gone");
  await press("Save");
  await screen.findByText("Saved for Germany");
  expect(Object.fromEntries(stored)).toEqual({ DE: "postcode", BR: null });
});

it("returns a country to Pakshi after its calculator left the site", async () => {
  const stored = renderCalculators({ DE: "gone", BR: "postcode" });
  await screen.findByText("Buyers can't order in Germany", undefined, { timeout: 4000 });
  await press("Change: Germany");
  fireEvent.click(await screen.findByRole("radio", { name: /^Pakshi/u }));
  await press("Save");
  await screen.findByText("Saved for Germany");
  expect(screen.queryByText("Buyers can't order in Germany")).toBeNull();
  expect(Object.fromEntries(stored)).toEqual({ DE: null, BR: "postcode" });
});

it("asks for a missing rate only while Pakshi works out the tax", async () => {
  renderCalculators({ DE: null, BR: "postcode" });
  await screen.findByRole("button", { name: "Change: Brazil" }, { timeout: 4000 });
  expect(screen.queryByText("No rate yet")).toBeNull();
  await press("Change: Brazil");
  fireEvent.click(await screen.findByRole("radio", { name: /^Pakshi/u }));
  await press("Save");
  await screen.findByText("No rate yet");
});

it("works out the tax on each side of a limit as an order would", async () => {
  const place = { country: "IN", region: "", name: "India", taxName: "GST", sources: [] };
  const kind = {
    kind: null,
    title: "Most goods",
    now: null,
    later: [],
    earlier: [],
    pakshis: null,
  };
  renderStudio<"staff.me" | "studio.open" | "taxes.places" | "pricing.markets">(
    "settings/tax/IN/rate",
    ({ call }) => {
      switch (call) {
        case "staff.me":
          return Response.json({
            ok: { ...member, permissions: ["settings.edit", "payments.read"] },
          });
        case "studio.open":
          return Response.json({
            ok: { ...site, shop: { currency: "INR", deliverTo: ["IN"], hasCouriers: false } },
          });
        case "taxes.places":
          return Response.json({
            ok: {
              issuer: "loom",
              withoutTax: [],
              places: [{ ...place, kinds: [{ ...kind, products: 1 }] }],
            } satisfies Answer<"taxes.places">,
          });
        case "pricing.markets":
          return Response.json({ ok: [{ id: "default", currency: "INR", countries: [] }] });
        default:
          return Response.json({ ok: [] });
      }
    },
  );
  const type = (label: RegExp | string, value: string) => {
    const field = screen.getByRole("textbox", { name: label });
    fireEvent.input(field, { target: { value } });
    fireEvent.blur(field);
  };
  await screen.findByRole("textbox", { name: "Rate" }, { timeout: 4000 });
  type("Rate", "18");
  await screen.findByText("Of a price of ₹100, ₹15.25 is tax. The buyer still pays ₹100.");
  fireEvent.click(screen.getByRole("checkbox", { name: "Cheap pieces have a lower rate" }));
  expect(screen.queryByText(/^Of a price of/u)).toBeNull();
  type("Lower rate", "5");
  type("Up to this price a piece", "2500");
  await screen.findByText(/^Of a price of ₹1,000, ₹47.62 is tax/u);
  screen.getByText(/^Of a price of ₹10,000, ₹1,525.42 is tax/u);
  // With the lower tax, a piece for ₹100 is still below a limit of ₹99 without tax.
  type("Rate", "20");
  type("Lower rate", "10");
  type("Up to this price a piece", "99");
  await screen.findByText(/^Of a price of ₹100, ₹9.09 is tax/u);
  screen.getByText(/^Of a price of ₹1,000, ₹166.67 is tax/u);
});
