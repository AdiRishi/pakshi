import { euCountries } from "@repo/addresses";
import { fireEvent, screen, waitFor } from "@testing-library/react";
import { expect, it } from "vitest";

import type { Answer, Question } from "../../../src/api.ts";
import { member, renderStudio, site } from "../studio.tsx";

const france = {
  place: "FR",
  ratesOf: { country: "FR", region: "" },
  goodsUpTo: null,
  taxNumber: null,
};
const germany = {
  place: "DE",
  ratesOf: { country: "FR", region: "" },
  goodsUpTo: 13500,
  taxNumber: "DE123456789",
};
type Issuer = Answer<"invoices.issuers">["issuers"][number];

async function edit(collects: Issuer["collects"]) {
  const issuer = {
    id: "tea",
    legalName: "Thé Vert",
    legalForm: "SAS",
    place: {
      line1: "1 rue du Thé",
      line2: "",
      city: "Paris",
      region: "",
      postcode: "75001",
      country: "FR",
    },
    timeZone: "Europe/Paris",
    taxNumberName: "VAT",
    taxNumber: "FR40123456824",
    otherNumbers: [{ name: "SIREN", number: "123456824" }],
    footer: "",
    yearStarts: 1,
    keepsFor: 11,
    invoiceFormat: "TV-",
    creditFormat: "TVC-",
    width: 4,
    collects,
    isMain: true,
    revision: "original",
    since: 1,
    until: null,
    next: {
      invoice: { number: "TV-0001", count: 1, hasBegun: true },
      credit_note: { number: "TVC-0001", count: 1, hasBegun: true },
    },
  } satisfies Issuer;
  let saved: Question<"invoices.save_issuer"> | undefined;
  renderStudio("settings/invoices/tea/edit", ({ call, input }) => {
    switch (call) {
      case "staff.me":
        return Response.json({ ok: { ...member, permissions: ["settings.edit"] } });
      case "studio.open":
        return Response.json({
          ok: {
            ...site,
            invoices: true,
            shop: { currency: "EUR", deliverTo: ["FR", "DE"], hasCouriers: false },
          },
        });
      case "invoices.issuers":
        return Response.json({
          ok: { issuers: [issuer], waiting: 0, mayHaveForgotten: false, toConfirm: [] },
        });
      case "invoices.country":
        return Response.json({
          ok: {
            taxNumber: {
              name: input.country === "FR" ? "VAT" : "Tax number",
              example: input.country === "FR" ? "FR40123456824" : null,
              isNeeded: false,
            },
            otherNumbers:
              input.country === "FR"
                ? [{ name: "SIREN", example: "123456824", isNeeded: true }]
                : [],
            legalForm: null,
            yearStarts: 1,
            keepsFor: 11,
            isKnown: true,
            numberLength: null,
            asksBuyersFor: null,
            hasSeveralCurrencies: false,
            invoiceFormat: "TV-",
            creditFormat: "TVC-",
          } satisfies Answer<"invoices.country">,
        });
      case "taxes.country":
        return Response.json({ ok: { isKnown: true } });
      case "invoices.preview":
        return Response.json({ ok: { html: "", invoice: "TV-0001", credit_note: "TVC-0001" } });
      case "invoices.save_issuer":
        saved = input;
        return Response.json({ ok: { id: issuer.id, revision: "edited" } });
      default:
        return Response.json({ ok: [] });
    }
  });
  const eu = await screen.findByRole("checkbox", { name: /one-stop shop/u }, { timeout: 4000 });
  async function save() {
    fireEvent.click(await screen.findByRole("button", { name: "Save" }));
    await waitFor(() => expect(saved).toBeDefined());
    return saved?.issuer.collects;
  }
  return { eu, save };
}

it("adds EU rates only for countries without a registration", async () => {
  const { eu, save } = await edit([france, germany]);
  fireEvent.click(eu);
  expect(screen.queryByDisplayValue("DE123456789")).toBeTruthy();
  const covered = await save();
  expect(covered).toHaveLength(27);
  expect(covered?.filter((row) => row.place === "DE")).toEqual([germany]);
  expect(covered).toContainEqual({
    place: "IT",
    ratesOf: { country: "IT", region: "" },
    goodsUpTo: null,
    taxNumber: null,
  });
});

it("keeps custom registrations when leaving the EU scheme after reopening", async () => {
  const defaults = euCountries
    .filter((country) => country !== "FR" && country !== "DE")
    .map((country) => ({
      taxNumber: null,
      goodsUpTo: null,
      ratesOf: { region: "", country },
      place: country,
    }));
  const { eu, save } = await edit([france, germany, ...defaults]);
  expect(eu.getAttribute("aria-checked")).toBe("true");
  fireEvent.click(eu);
  expect(await save()).toEqual([france, germany]);
});

it("starts with a fresh registration when the country changes", async () => {
  const { save } = await edit([france, germany]);
  fireEvent.click(screen.getByText("Germany"));
  fireEvent.click(await screen.findByRole("option", { name: "Spain" }));
  expect(await save()).toEqual([
    france,
    { place: "ES", ratesOf: { country: "ES", region: "" }, goodsUpTo: null, taxNumber: null },
  ]);
});

it("leaves Washington's registration number and limit off a California registration", async () => {
  const washington = {
    place: "US-WA",
    ratesOf: { country: "US", region: "WA" },
    goodsUpTo: 21700,
    taxNumber: "WA-54321",
  };
  const { save } = await edit([france, washington]);
  fireEvent.click(await screen.findByRole("combobox", { name: "State or region" }));
  fireEvent.click(await screen.findByRole("option", { name: "California" }));
  expect(await save()).toEqual([
    france,
    { place: "US-CA", ratesOf: { country: "US", region: "CA" }, goodsUpTo: null, taxNumber: null },
  ]);
});

it("keeps existing registrations when moving the business and clears the former tax number", async () => {
  await edit([france, germany]);
  const [address] = screen.getAllByRole("combobox", { name: "Country" });
  if (!address) throw new Error("Missing address country");
  fireEvent.click(address);
  fireEvent.click(await screen.findByRole("option", { name: "Spain" }));
  const number = await screen.findByRole("textbox", { name: "Tax number" });
  expect(number).toHaveProperty("value", "");
  expect(screen.queryByDisplayValue("123456824")).toBeNull();
  expect(screen.getByDisplayValue("DE123456789")).toBeTruthy();
  expect(screen.getByText("The rates of France")).toBeTruthy();

  fireEvent.click(screen.getByRole("button", { name: "Discard" }));
  await screen.findByDisplayValue("FR40123456824");
  expect(screen.getByDisplayValue("123456824")).toBeTruthy();
  expect(screen.queryByRole("button", { name: "Save" })).toBeNull();
});
