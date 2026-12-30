import { euCountries } from "@repo/addresses";
import { wireMoney, withoutAmounts } from "@repo/definition/wire";
import { fireEvent, screen, waitFor } from "@testing-library/react";
import { expect, it } from "vitest";

import type { Answer, Question } from "../../../src/api.ts";
import { words } from "../../../src/settings/invoices/words.ts";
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
  goodsUpTo: wireMoney(13500, "GBP"),
  taxNumber: "DE123456789",
};
type Issuer = Answer<"invoices.issuers">["issuers"][number];

async function edit(
  collects: Issuer["collects"] | "new",
  taxCountry = (country: string) => Response.json({ ok: { isKnown: country !== "US" } }),
  seesAmounts = true,
) {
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
    collects: collects === "new" ? [] : collects,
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
  const route = collects === "new" ? "settings/invoices/new" : "settings/invoices/tea/edit";
  renderStudio(route, ({ call, input }) => {
    switch (call) {
      case "staff.me":
        return Response.json({
          ok: {
            ...member,
            permissions: seesAmounts ? ["settings.edit", "payments.read"] : ["settings.edit"],
          },
        });
      case "studio.open":
        return Response.json({
          ok: {
            ...site,
            invoices: true,
            payments: seesAmounts,
            currencies: seesAmounts ? ["EUR", "GBP"] : [],
            shop: { currency: "EUR", deliverTo: ["FR", "DE"], hasCouriers: false },
          },
        });
      case "pricing.markets":
        return Response.json({
          ok: [
            {
              id: "default",
              name: "Europe",
              currency: "EUR",
              countries: ["FR", "DE"],
              revision: 0,
            },
            { id: "uk", name: "UK", currency: "GBP", countries: ["GB"], revision: 1 },
          ] satisfies Answer<"pricing.markets">,
        });
      case "invoices.issuers":
        return Response.json({
          ok: {
            issuers: [seesAmounts ? { ...issuer, ...saved?.issuer } : withoutAmounts(issuer)],
            waiting: 0,
            mayHaveForgotten: false,
            toConfirm: [],
          },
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
        return taxCountry(input.country);
      case "invoices.preview":
        return Response.json({ ok: { html: "", invoice: "TV-0001", credit_note: "TVC-0001" } });
      case "invoices.save_issuer":
        saved = input;
        return Response.json({ ok: { id: issuer.id, revision: "edited" } });
      default:
        return Response.json({ ok: [] });
    }
  });
  if (seesAmounts) await screen.findAllByRole("combobox", { name: "Country" }, { timeout: 4000 });
  async function save() {
    if (collects === "new") await screen.findByText(/TV-0001.*TVC-0001/u);
    fireEvent.click(await screen.findByRole("button", { name: "Save" }));
    if (collects === "new")
      fireEvent.click(await screen.findByRole("button", { name: words.en.firstConfirm }));
    await waitFor(() => expect(saved).toBeDefined());
    return saved?.issuer.collects;
  }
  return { save };
}

it("shows the saved goods limit in pounds after reopening a euro shop", async () => {
  const { save } = await edit([france, { ...germany, goodsUpTo: wireMoney(13500, "EUR") }]);
  fireEvent.click(await screen.findByRole("combobox", { name: "Currency" }));
  fireEvent.click(await screen.findByRole("option", { name: "GBP" }));
  expect(await save()).toEqual([france, germany]);
  await screen.findByText(/goods up to £135\.00/u);
  fireEvent.click(await screen.findByRole("link", { name: "Edit" }));
  await screen.findByDisplayValue("£135.00");
});

it("keeps an issuer with a hidden limit read-only even on the edit link", async () => {
  await edit([france, germany], undefined, false);
  await screen.findByText(words.en.noAmounts);
  expect(screen.queryByRole("textbox", { name: "Legal name" })).toBeNull();
  expect(screen.queryByRole("link", { name: "Edit" })).toBeNull();
});

it("adds EU rates only for countries without a registration", async () => {
  const { save } = await edit([france, germany]);
  fireEvent.click(await screen.findByRole("checkbox", { name: /one-stop shop/u }));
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
  const { save } = await edit([france, germany, ...defaults]);
  const eu = await screen.findByRole("checkbox", { name: /one-stop shop/u });
  expect(eu.getAttribute("aria-checked")).toBe("true");
  fireEvent.click(eu);
  expect(await save()).toEqual([france, germany]);
});

it("starts with a fresh registration when the country changes", async () => {
  const { save } = await edit([france, germany]);
  fireEvent.click(await screen.findByText("Germany"));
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
    goodsUpTo: wireMoney(21700, "USD"),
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

async function moveBusiness(country: string) {
  const [address] = screen.getAllByRole("combobox", { name: "Country" });
  if (!address) throw new Error("Missing address country");
  fireEvent.click(address);
  fireEvent.click(await screen.findByRole("option", { name: country }));
}

async function moveTo(country: string, street: string, city: string, postcode: string) {
  await moveBusiness(country);
  const fill = async (name: string | RegExp, value: string) =>
    fireEvent.input(await screen.findByRole("textbox", { name }), { target: { value } });
  await fill("Street and number", street);
  await fill(/^(Postcode|ZIP code)$/u, postcode);
  await fill(/^(Town or city|City)$/u, city);
}

const madrid = () => moveTo("Spain", "Calle Mayor 1", "Madrid", "28001");

async function throughUnitedStates() {
  await moveBusiness("United States");
  await screen.findByText(/doesn't know the tax rates/u);
}

it("keeps home registration when a merchant corrects a country without known rates", async () => {
  const { save } = await edit([france, germany]);
  await throughUnitedStates();
  await madrid();
  expect(await save()).toEqual([
    france,
    germany,
    { place: "ES", ratesOf: { country: "ES", region: "" }, goodsUpTo: null, taxNumber: null },
  ]);
});

it("registers a new business in its final country after an initial choice without rates", async () => {
  const { save } = await edit("new");
  await throughUnitedStates();
  await madrid();
  fireEvent.input(screen.getByRole("textbox", { name: "Legal name" }), {
    target: { value: "Teatro" },
  });
  expect(await save()).toEqual([
    { place: "ES", ratesOf: { country: "ES", region: "" }, goodsUpTo: null, taxNumber: null },
  ]);
});

it("respects removal of a home registration even after correcting a country without rates", async () => {
  const { save } = await edit([france, germany]);
  fireEvent.click(await screen.findByRole("button", { name: "Remove: France" }));
  await throughUnitedStates();
  await madrid();
  expect(await save()).toEqual([germany]);
});

it("respects removing a manual registration while the home country has no known rates", async () => {
  const us = {
    place: "US",
    ratesOf: { country: "US", region: "" },
    goodsUpTo: null,
    taxNumber: "US123",
  };
  const { save } = await edit([france, us]);
  await throughUnitedStates();
  fireEvent.click(screen.getByRole("button", { name: "Remove: United States" }));
  await madrid();
  expect(await save()).toEqual([france]);
});

it("adds the new home registration on a saved move without overwriting other registrations", async () => {
  const { save } = await edit([france, germany]);
  await madrid();
  expect(await save()).toEqual([
    france,
    germany,
    { place: "ES", ratesOf: { country: "ES", region: "" }, goodsUpTo: null, taxNumber: null },
  ]);
});

it("keeps a business that collects only abroad opted out at home after a move", async () => {
  const { save } = await edit([germany]);
  await madrid();
  expect(await save()).toEqual([germany]);
});

it("keeps a registration the business already has in its new home country", async () => {
  const { save } = await edit([france, germany]);
  await moveTo("Germany", "Friedrichstraße 1", "Berlin", "10115");
  expect(await save()).toEqual([france, germany]);
});

it("leaves registration to the merchant in a country without known rates", async () => {
  const { save } = await edit([france, germany]);
  await moveTo("United States", "1 Main St", "Seattle", "98101");
  expect(await save()).toEqual([france, germany]);
});

it("waits for the new country's rates before saving a move after a failed lookup", async () => {
  let offline = true;
  const { save } = await edit([france], (country) =>
    country === "ES" && offline
      ? Response.json({ refused: { code: "condition", message: "Rates unavailable" } })
      : Response.json({ ok: { isKnown: true } }),
  );
  await madrid();
  const retry = await screen.findByRole("button", { name: "Try again" });
  expect(screen.getByRole("button", { name: "Save" }).getAttribute("aria-disabled")).toBe("true");
  offline = false;
  fireEvent.click(retry);
  await screen.findByRole("button", { name: "Remove: Spain" });
  expect(await save()).toContainEqual({
    place: "ES",
    ratesOf: { country: "ES", region: "" },
    goodsUpTo: null,
    taxNumber: null,
  });
});

it("restores the business identifiers when discarding a move", async () => {
  await edit([france, germany]);
  await moveBusiness("Spain");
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
