import { euCountries } from "@repo/addresses";
import { wireMoney, withoutAmounts } from "@repo/definition/wire";
import { pageAgent } from "@repo/ui";
import { act, fireEvent, screen, waitFor, within } from "@testing-library/react";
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
const washington = {
  place: "US-WA",
  ratesOf: { country: "US", region: "WA" },
  goodsUpTo: wireMoney(21700, "USD"),
  taxNumber: "WA-54321",
};
const spain = {
  place: "ES",
  ratesOf: { country: "ES", region: "" },
  goodsUpTo: null,
  taxNumber: null,
};
type Issuer = Answer<"invoices.issuers">["issuers"][number];

async function edit(
  collects: Issuer["collects"] | "new",
  {
    taxCountry = (country) => Response.json({ ok: { isKnown: country !== "US" } }),
    seesAmounts = true,
    directTax = false,
    language = "en",
  }: {
    taxCountry?: (country: string) => Response | Promise<Response>;
    seesAmounts?: boolean;
    directTax?: boolean;
    language?: "en" | "fr";
  } = {},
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
  const route = collects === "new" ? "settings/invoices" : "settings/invoices/tea/edit";
  renderStudio(route, ({ call, input }) => {
    switch (call) {
      case "staff.me":
        return Response.json({
          ok: {
            ...member,
            language,
            permissions: seesAmounts ? ["settings.edit", "payments.read"] : ["settings.edit"],
          },
        });
      case "studio.open":
        return Response.json({
          ok: {
            ...site,
            invoices: true,
            payments: seesAmounts,
            tax: directTax && seesAmounts ? { name: "GST", percent: 18 } : null,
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
            issuers:
              collects === "new" && !saved
                ? []
                : [seesAmounts ? { ...issuer, ...saved?.issuer } : withoutAmounts(issuer)],
            waiting: 0,
            mayHaveForgotten: false,
            toConfirm: [],
          },
        });
      case "invoices.country":
        return Response.json({
          ok: {
            taxNumber:
              input.country === "IN"
                ? {
                    name: "GSTIN",
                    example: "08AAPFR1234C1Z5",
                    isNeeded: true,
                    neededForPayments: directTax,
                  }
                : {
                    name: input.country === "FR" ? "VAT" : "Tax number",
                    example: input.country === "FR" ? "FR40123456824" : null,
                    isNeeded: false,
                    neededForPayments: false,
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
            asksBuyersFor: directTax && input.country === "IN" ? "region" : null,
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
  if (seesAmounts)
    await screen.findAllByRole(
      "combobox",
      { name: language === "fr" ? "Pays" : "Country" },
      { timeout: 4000 },
    );
  async function save() {
    if (collects === "new") await screen.findByText(/TV-0001.*TVC-0001/u);
    fireEvent.click(await screen.findByRole("button", { name: "Save" }));
    if (collects === "new")
      fireEvent.click(await screen.findByRole("button", { name: words.en.firstConfirm }));
    await waitFor(() => expect(saved).toBeDefined());
    return saved?.issuer.collects;
  }
  return { save, submitted: () => saved };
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
  await edit([france, germany], { seesAmounts: false });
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
  fireEvent.click(within(await screen.findByRole("listbox")).getByText(country));
}

async function moveTo(country: string, street: string, city: string, postcode: string) {
  await moveBusiness(country);
  const fill = async (name: string | RegExp, value: string) =>
    fireEvent.input(await screen.findByRole("textbox", { name }), { target: { value } });
  await fill("Street and number", street);
  await fill(/^(Postcode|ZIP code|PIN code)$/u, postcode);
  await fill(/^(Town or city|City)$/u, city);
}

const madrid = () => moveTo("Spain", "Calle Mayor 1", "Madrid", "28001");

async function throughUnitedStates() {
  await moveBusiness("United States");
  await screen.findByText(/doesn't know the tax rates/u);
}

const choose = (name: "Yes" | "No") => fireEvent.click(screen.getByRole("radio", { name }));

it("requires an answer for the first known country and reopens an explicit no", async () => {
  const { save, submitted } = await edit("new");
  await madrid();
  fireEvent.input(screen.getByRole("textbox", { name: "Legal name" }), {
    target: { value: "Teatro" },
  });
  await screen.findByText(/TV-0001.*TVC-0001/u);
  expect(screen.queryByRole("button", { name: "Remove: Spain" })).toBeNull();
  const question = screen.getByRole("radiogroup", {
    name: "Do you collect tax nationwide (Spain)?",
  });
  expect(screen.queryByRole("radio", { checked: true })).toBeNull();
  fireEvent.click(screen.getByRole("button", { name: "Save" }));
  await waitFor(() => expect(question.getAttribute("aria-invalid")).toBe("true"));
  expect(submitted()).toBeUndefined();
  expect(screen.queryByRole("alertdialog")).toBeNull();
  choose("No");
  expect(await save()).toEqual([]);
  fireEvent.click(await screen.findByRole("link", { name: "Edit" }));
  await screen.findByRole("radio", { name: "No", checked: true });
});

it("keeps a registration the seller added before moving the business", async () => {
  const { save } = await edit([germany]);
  fireEvent.click(await screen.findByRole("button", { name: "Add a place" }));
  const country = screen.getAllByRole("combobox", { name: "Country" }).at(-1);
  if (!country) throw new Error("Missing registration country");
  fireEvent.click(country);
  fireEvent.click(await screen.findByRole("option", { name: "France" }));
  await screen.findByRole("button", { name: "Remove: France" });
  await madrid();
  choose("No");
  expect(await save()).toEqual([germany, france]);
});

it("keeps foreign and regional registrations on a move without adding the new country", async () => {
  const { save, submitted } = await edit([france, germany, washington]);
  await madrid();
  expect(screen.queryByRole("button", { name: "Remove: Spain" })).toBeNull();
  expect(screen.queryByRole("radio", { checked: true })).toBeNull();
  choose("No");
  expect(await save()).toEqual([france, germany, washington]);
  expect(submitted()?.expected).toMatchObject({
    revision: "original",
    next: { invoice: { number: "TV-0001" }, credit_note: { number: "TVC-0001" } },
  });
});

it("adds only the country the seller chooses after correcting an address without rates", async () => {
  const { save } = await edit("new");
  await throughUnitedStates();
  choose("No");
  await madrid();
  expect(screen.queryByRole("radio", { checked: true })).toBeNull();
  fireEvent.input(screen.getByRole("textbox", { name: "Legal name" }), {
    target: { value: "Teatro" },
  });
  choose("Yes");
  expect(await save()).toEqual([spain]);
});

it("respects removal of a home registration even after correcting a country without rates", async () => {
  const { save } = await edit([france, germany]);
  fireEvent.click(await screen.findByRole("button", { name: "Remove: France" }));
  await throughUnitedStates();
  await madrid();
  choose("No");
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
  screen.getByRole("radio", { name: "No", checked: true });
  await madrid();
  choose("No");
  expect(await save()).toEqual([france]);
});

it("keeps an unsaved yes and a separate no through repeated country changes", async () => {
  const { save } = await edit([germany]);
  fireEvent.click(await screen.findByRole("radio", { name: "Yes" }));
  await throughUnitedStates();
  choose("No");
  await moveBusiness("France");
  await screen.findByRole("radio", { name: "Yes", checked: true });
  await moveTo("United States", "1 Main St", "Seattle", "98101");
  screen.getByRole("radio", { name: "No", checked: true });
  expect(await save()).toEqual([germany, france]);
});

it("preserves the EU registrations when the business moves to another member country", async () => {
  const { save } = await edit([germany]);
  fireEvent.click(await screen.findByRole("checkbox", { name: /one-stop shop/u }));
  await madrid();
  screen.getByRole("radio", { name: "Yes", checked: true });
  const saved = await save();
  expect(saved).toHaveLength(26);
  expect(saved).toContainEqual(germany);
  expect(saved).toContainEqual(spain);
  expect(saved?.some(({ place }) => place === "FR")).toBe(false);
});

it("keeps a registration the business already has in its new home country", async () => {
  const { save } = await edit([france, germany]);
  await moveTo("Germany", "Friedrichstraße 1", "Berlin", "10115");
  expect(await save()).toEqual([france, germany]);
});

it("leaves registration to the merchant in a country without known rates", async () => {
  const { save } = await edit([france, germany, washington]);
  await moveTo("United States", "1 Main St", "Seattle", "98101");
  expect(screen.queryByRole("radio", { checked: true })).toBeNull();
  choose("Yes");
  expect(screen.getAllByRole("button", { name: "Remove: United States" })).toHaveLength(2);
  choose("No");
  expect(await save()).toEqual([france, germany, washington]);
});

it("waits for the new country's rates before saving a move after a failed lookup", async () => {
  let offline = true;
  const { save } = await edit([france], {
    taxCountry: (country) =>
      country === "ES" && offline
        ? Response.json({ refused: { code: "condition", message: "Rates unavailable" } })
        : Response.json({ ok: { isKnown: true } }),
  });
  await madrid();
  const retry = await screen.findByRole("button", { name: "Try again" });
  expect(screen.getByRole("button", { name: "Save" }).getAttribute("aria-disabled")).toBe("true");
  choose("No");
  offline = false;
  fireEvent.click(retry);
  await waitFor(() =>
    expect(screen.getByRole("button", { name: "Save" }).getAttribute("aria-disabled")).not.toBe(
      "true",
    ),
  );
  expect(screen.queryByRole("button", { name: "Remove: Spain" })).toBeNull();
  expect(await save()).toEqual([france]);
});

it("ignores a late rate lookup for a previous country after the seller has answered", async () => {
  const started = Promise.withResolvers<void>();
  const rates = Promise.withResolvers<Response>();
  const { save } = await edit([france], {
    taxCountry: (country) => {
      if (country !== "ES") return Response.json({ ok: { isKnown: true } });
      started.resolve();
      return rates.promise;
    },
  });
  await moveBusiness("Spain");
  await started.promise;
  await screen.findByRole("radiogroup", { name: /Spain/u });
  choose("Yes");
  await moveTo("Germany", "Friedrichstraße 1", "Berlin", "10115");
  choose("No");
  await act(async () => {
    rates.resolve(Response.json({ ok: { isKnown: true } }));
    await rates.promise;
  });
  screen.getByRole("radio", { name: "No", checked: true });
  expect(await save()).toEqual([france, spain]);
});

it("allows an Indian seller to decline without a GSTIN when direct payments have no tax", async () => {
  const { save } = await edit([]);
  await moveTo("India", "14 Johari Bazar Road", "Jaipur", "302003");
  choose("No");
  expect(await save()).toEqual([]);
});

it.each([false, true])(
  "requires a GSTIN when collecting in India or taxing direct payments (%s)",
  async (directTax) => {
    const { save, submitted } = await edit([], { directTax, seesAmounts: !directTax });
    await screen.findByRole("radiogroup", { name: /France/u });
    await moveTo("India", "14 Johari Bazar Road", "Jaipur", "302003");
    choose(directTax ? "No" : "Yes");
    const number = screen.getByRole("textbox", { name: "GSTIN" });
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => expect(number.getAttribute("aria-invalid")).toBe("true"));
    expect(submitted()).toBeUndefined();
    fireEvent.input(number, { target: { value: "08AABCR1234M1Z5" } });
    expect(await save()).toEqual(
      directTax
        ? []
        : [
            {
              place: "IN",
              ratesOf: { country: "IN", region: "" },
              goodsUpTo: null,
              taxNumber: null,
            },
          ],
    );
  },
);

it("offers the shop registration question and both answers in French", async () => {
  await edit([], { language: "fr" });
  const label = "Collectez-vous la taxe dans tout le pays (France) ?";
  await screen.findByRole("radiogroup", { name: label });
  screen.getByRole("radio", { name: "Non", checked: true });
  const result = await pageAgent().act({
    steps: [{ ref: label, action: "setValue", args: ["Oui"] }],
  });
  expect(result.ok).toBe(true);
  await screen.findByRole("radio", { name: "Oui", checked: true });
  await screen.findByRole("button", { name: "Retirer: France" });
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
