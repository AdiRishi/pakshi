import { assert, expect, it } from "vitest";

import { employee, employer } from "../business.ts";
import { addDeliveries, addProduct, browserOf, type SeenPage } from "../buyer.ts";
import { openShop } from "../site.ts";

const contact = { ...employee, country: "GB" };
const collect = { ...contact, delivery: "collect" };
const company = { ...contact, forCompany: "true" };
const lagoon = {
  forCompany: "true",
  companyName: "Lagoon Textiles Ltd",
  billingCountry: "MU",
  billingLine1: "8 Royal Road",
  billingLine2: "Suite 4",
  billingCity: "Port Louis",
  billingPostcode: "11328",
  billingNumber0: "20456789",
  billingNumber1: "C07012345",
};

/** A guest whose browser runs no scripts, at the checkout with a £120 shirt. */
async function guestCheckout(language: string | null = null, options = {}) {
  const shop = await openShop(options);
  await addDeliveries(shop);
  const { ids } = await addProduct(shop, { sizes: { S: [12000, 1] } });
  const guest = browserOf(shop, "guest", null, language);
  await guest.add(ids["S"] ?? "");
  const url = await guest.checkout();
  /** Sends what the page asks for. Nobody can fill in a field that it doesn't have. */
  const send = (page: SeenPage, typed: Readonly<Record<string, string>>) => {
    for (const name of Object.keys(typed)) expect(page.html).toContain(`name="${name}"`);
    const hidden = [...page.html.matchAll(/<input type="hidden" name="(\w+)" value="(\w*)"/gu)];
    return guest.send(url, {
      ...Object.fromEntries(hidden.map(([, name = "", value = ""]) => [name, value])),
      ...typed,
    });
  };
  const payAt = async ({ location, text }: SeenPage) => {
    assert.isNotNull(location, text);
    const bank = guest.bankOn(await guest.get(location));
    assert.isNotNull(bank);
    await shop.pay(bank);
    return guest.orderAt(await guest.comeBack(location.replace(/\/go$/u, "")));
  };
  const buyerOn = async (order: string) => {
    const [invoice] = await shop.staff("invoices.about", { source: "shop", sourceId: order });
    assert.isDefined(invoice);
    return (await shop.staff("invoices.get", { id: invoice.id })).document.buyer;
  };
  return { shop, guest, url, open: () => guest.get(url), send, payAt, buyerOn };
}

it("bills a company abroad for goods that go to somebody else, without scripts", async () => {
  const { shop, guest, open, send, payAt, buyerOn } = await guestCheckout();
  const first = await open();
  expect(first.html).not.toContain('name="companyName"');

  const british = await send(first, { ...company, delivery: "post", looks: "billing" });
  expect(british.text).toMatch(/Postcode.*VAT.*GB123456789/u);
  const { billingNumber1: _, ...typed } = lagoon;
  const goods = {
    ...contact,
    delivery: "post",
    recipient: "Sam Green",
    line1: "1 Mill Street",
    city: "Leeds",
    postcode: "LS1 1AA",
  };
  const mauritian = await send(british, { ...goods, ...typed, looks: "billing" });
  expect(mauritian.text).toMatch(/VAT.*20456789.*BRN.*C07012345/u);
  // The numbers and the postcode of one country mean nothing in another.
  expect(mauritian.html).toContain('value="8 Royal Road"');
  expect(mauritian.html).not.toContain('value="20456789"');

  const wrong = await send(mauritian, {
    ...goods,
    ...lagoon,
    companyName: "",
    billingPostcode: "LS1 1AA",
  });
  expect(wrong.location).toBeNull();
  expect(wrong.html).toContain('href="#field-companyName"');
  expect(wrong.html).toContain('href="#field-billingPostcode"');
  for (const kept of ["Sam Green", "8 Royal Road", "20456789", "C07012345"])
    expect(wrong.html).toContain(`value="${kept}"`);

  const id = await payAt(await send(wrong, { ...goods, ...lagoon }));
  expect(await buyerOn(id)).toEqual(employer);
  expect(await guest.order(id)).toMatchObject({
    buyerName: "Asha Verma",
    address: { lines: ["Sam Green", "1 Mill Street", "Leeds", "LS1 1AA", "United Kingdom"] },
  });
  expect(shop.emails).toMatchObject([{ to: "asha@home.example" }]);
});

it("asks for the fields of another billing country before it takes the money", async () => {
  const { shop, open, send, payAt, buyerOn } = await guestCheckout();
  const unseen = await send(await open(), { ...collect, forCompany: "true" });
  expect(unseen.location).toBeNull();
  expect(unseen.text).toContain("Check the company details");
  const { billingNumber1: _, ...typed } = lagoon;
  const changed = await send(unseen, { ...collect, ...typed });
  expect(changed.location).toBeNull();
  expect(changed.text).toContain("BRN");
  expect(await shop.paymentsAtBank()).toEqual([]);
  const id = await payAt(await send(changed, { ...collect, ...lagoon }));
  expect(await buyerOn(id)).toEqual(employer);
});

const mistakes = [
  {
    language: "en-GB",
    address: { billingCountry: "AU", billingLine1: "12 George Street", billingCity: "Sydney" },
    region: { billingRegion: "NSW", billingPostcode: "2000" },
    wrong: { billingNumber0: "123" },
    says: "This isn't a valid ABN.",
    right: { billingNumber0: "51 824 753 556" },
    billed: { taxNumber: { name: "ABN", number: "51 824 753 556" }, otherNumbers: [] },
  },
  {
    language: "en-GB",
    address: { billingCountry: "IN", billingLine1: "4 MI Road", billingCity: "Jaipur" },
    region: { billingRegion: "RJ", billingPostcode: "302001" },
    wrong: { billingNumber0: "27AAPFR1234C1Z5" },
    says: "This GSTIN belongs to another region than the billing address.",
    right: { billingNumber0: "08AAPFR1234C1Z5" },
    billed: { taxNumber: { name: "GSTIN", number: "08AAPFR1234C1Z5" }, otherNumbers: [] },
  },
  {
    language: "fr",
    address: { billingCountry: "FR", billingLine1: "5 rue de Lille", billingCity: "Paris" },
    region: { billingPostcode: "75007" },
    wrong: { billingNumber1: "" },
    says: "Veuillez remplir ce champ.",
    right: { billingNumber1: "123 456 824" },
    billed: { taxNumber: null, otherNumbers: [{ name: "SIREN", number: "123 456 824" }] },
  },
] as const;

it.each(mistakes)(
  "checks the registrations of a company in $address.billingCountry when the guest collects the order",
  async ({ language, address, region, wrong, says, right, billed }) => {
    const { shop, open, send, payAt, buyerOn } = await guestCheckout(language);
    const start = await send(await open(), { ...collect, forCompany: "true", looks: "billing" });
    const typed = { ...collect, forCompany: "true", companyName: "Moor Studio", ...address };
    const page = await send(start, { ...typed, looks: "billing" });
    const refused = await send(page, { ...typed, ...region, ...wrong });
    expect(refused.location).toBeNull();
    expect(refused.text).toContain(says);
    expect(await shop.paymentsAtBank()).toEqual([]);
    const id = await payAt(await send(refused, { ...typed, ...region, ...right }));
    expect(await buyerOn(id)).toMatchObject({ kind: "business", name: "Moor Studio", ...billed });
  },
);

it("offers the saved company again, and bills the guest once they buy for themselves", async () => {
  const { shop, guest, open, send, payAt, buyerOn } = await guestCheckout();
  const start = await send(await open(), { ...collect, forCompany: "true" });
  const { billingNumber1: _, ...typed } = lagoon;
  const page = await send(start, { ...collect, ...typed, looks: "billing" });
  const { location } = await send(page, { ...collect, ...lagoon });
  const bank = guest.bankOn(await guest.get(location ?? ""));
  assert.isNotNull(bank);

  const resumed = await open();
  for (const saved of ["Lagoon Textiles Ltd", "11328", "20456789", "C07012345"])
    expect(resumed.html).toContain(`value="${saved}"`);
  const { forCompany: __, ...unticked } = lagoon;
  const personal = await send(resumed, { ...collect, ...unticked });
  expect(await shop.pay(bank)).toBe(false);
  const id = await payAt(personal);
  expect(await buyerOn(id)).toEqual({ kind: "individual", name: "Asha Verma", place: null });
});

it("offers no company invoice in a shop that issues none", async () => {
  const { open } = await guestCheckout(null, { seller: false });
  expect((await open()).html).not.toContain('name="forCompany"');
});
