import { assert, expect, it } from "vitest";

import { browserOf } from "../people.ts";
import { documentsOf, jaipur, openSchool, saveIssuer, withTax } from "../school.ts";
import { day, openSite } from "../site.ts";

const company = { forCompany: "true", looks: "billing" };
const lagoon = {
  forCompany: "true",
  companyName: "Lagoon Textiles Ltd",
  billingCountry: "MU",
  billingLine1: "8 Royal Road",
  billingCity: "Port Louis",
  billingPostcode: "11328",
  billingNumber0: "20456789",
  billingNumber1: "C07012345",
};

it("lets a guest choose a company and change its country without scripts", async () => {
  const site = await openSchool();
  const guest = browserOf(site, null, "guest-1");
  const { id, url } = await guest.start({ title: "Piano lesson" });
  const first = await guest.get(url);
  expect(first.text).toContain("I'm buying for a company");
  expect(first.html).not.toContain('name="companyName"');
  const email = "asha@home.example";
  const british = await guest.press(url, first, { ...company, email });
  expect(british.html).toContain('value="asha@home.example"');
  expect(british.text).toContain("GB123456789");

  const changed = await guest.press(url, british, {
    email,
    forCompany: "true",
    companyName: lagoon.companyName,
    billingLine1: lagoon.billingLine1,
    billingCountry: "MU",
    billingNumber0: "GB987654321",
  });
  expect(changed.text).toContain("Check the company details");
  expect(changed.html).toContain('value="8 Royal Road"');
  expect(changed.html).not.toContain("GB987654321");
  expect(changed.text).toContain("BRN");
  const wrong = await guest.press(url, changed, { ...lagoon, email, companyName: "" });
  expect(wrong.html).toContain('id="wrong-companyName"');
  expect(wrong.html).toContain('value="C07012345"');
  await guest.payAt(url, { page: wrong, answers: { ...lagoon, email } });
  expect(await documentsOf(site, id)).toMatchObject([
    {
      buyer: {
        kind: "business",
        name: "Lagoon Textiles Ltd",
        place: { country: "MU", city: "Port Louis", line1: "8 Royal Road" },
        taxNumber: { name: "VAT", number: "20456789" },
        otherNumbers: [{ name: "BRN", number: "C07012345" }],
      },
      place: { country: "GB" },
    },
  ]);
  expect(site.emails[0]?.to).toBe(email);
});

it("keeps the winning workshop checkout's company and supply state when the employee changes her mind", async () => {
  const site = await openSite({ definition: withTax({ name: "GST", percent: 18 }) });
  await saveIssuer(site, jaipur);
  await site.bank.feel({ closes: false });
  const asha = browserOf(site, "asha");
  const { id, url } = await asha.start({
    title: "Voice workshop",
    amount: 50_000,
    currency: "INR",
    opens: { workshops: "all" },
  });
  const state = { country: "IN", region: "MH" };
  const form = await asha.agree(url, { ...company, ...state });
  expect(form.text).toContain("GSTIN");
  const typed = {
    forCompany: "true",
    companyName: "Jaipur Music Ltd",
    billingCountry: "IN",
    billingLine1: "4 MI Road",
    billingCity: "Jaipur",
    billingRegion: "RJ",
    billingPostcode: "302001",
    billingNumber0: "08AAPFR1234C1Z5",
  };
  const wrong = await asha.press(url, form, {
    ...state,
    ...typed,
    billingNumber0: "27AAPFR1234C1Z5",
  });
  expect(wrong.text).toContain("This GSTIN belongs to another region");
  const missing = await asha.press(url, wrong, { ...typed, country: "IN" });
  expect(missing.html).toContain('id="wrong-region"');
  const first = asha.checkoutIn(await asha.press(url, missing, { ...state, ...typed }));
  assert.isNotNull(first);
  expect(asha.checkoutIn(await asha.press(url, missing, { ...state, ...typed }))).toBe(first);
  const reopened = await asha.get(url);
  expect(reopened.html).not.toContain("Jaipur Music Ltd");
  const second = asha.checkoutIn(await asha.press(url, reopened, { country: "IN", region: "RJ" }));
  assert.isNotNull(second);
  expect(second).not.toBe(first);
  expect(await site.bank.pay(first, { days: 2 })).toBe(true);
  await site.advance(3 * day);
  expect(await site.has("asha", "workshops")).toBe(true);
  expect(await documentsOf(site, id)).toMatchObject([
    {
      buyer: {
        name: "Jaipur Music Ltd",
        place: { region: "RJ" },
        taxNumber: { name: "GSTIN", number: "08AAPFR1234C1Z5" },
      },
      place: state,
      taxes: [{ name: "IGST", amount: 7627 }],
    },
  ]);
});

it("keeps a preset company private and refuses changes from a link holder", async () => {
  const site = await openSchool();
  const asha = browserOf(site, "asha");
  const other = browserOf(site, "ben");
  const workshop = { title: "Voice workshop", opens: { workshops: "all" } } as const;
  const { id, url } = await asha.start(workshop);
  const draft = await other.agree(url, company);
  const billing = {
    kind: "business",
    name: "Lind Music Ltd",
    place: {
      country: "GB",
      line1: "8 Dock Street",
      line2: "",
      city: "Leeds",
      region: "",
      postcode: "LS10 1JF",
    },
    taxNumber: { name: "VAT", number: "GB987654321" },
    otherNumbers: [],
  } as const;
  const buyer = { name: null, email: null, place: null, billing };
  expect(await asha.start({ ...workshop, buyer })).toEqual({ id, url });
  const stale = await other.press(url, draft, { ...lagoon });
  expect(other.checkoutIn(stale)).toBeNull();
  const page = await other.get(url);
  for (const value of ["Lind Music Ltd", "GB987654321", "8 Dock Street", 'name="forCompany"'])
    expect(page.html).not.toContain(value);
  await other.payAt(url, { answers: { ...lagoon, billingFieldsOf: "MU" } });
  expect(await documentsOf(site, id)).toMatchObject([{ buyer: billing }]);
  expect(await site.has("asha", "workshops")).toBe(true);
  expect(await site.has("ben", "workshops")).toBe(false);
});

it("keeps a guest's purchase personal after they untick the company choice", async () => {
  const site = await openSchool();
  const guest = browserOf(site, null, "guest-1");
  const { id, url } = await guest.start({ email: "asha@home.example" });
  const form = await guest.agree(url, company);
  expect(form.html).toContain('name="companyName"');
  await guest.payAt(url, { page: form, answers: { companyName: "Old name" } });
  expect(await documentsOf(site, id)).toMatchObject([{ buyer: { kind: "individual" } }]);
});

it("does not offer a company invoice without a direct tax", async () => {
  const site = await openSite();
  await saveIssuer(site);
  const guest = browserOf(site, null, "guest-1");
  const { url } = await guest.start({});
  expect((await guest.get(url)).html).not.toContain('name="forCompany"');
  await guest.payAt(url, { answers: { email: "asha@home.example" } });
  expect(site.emails).toMatchObject([{ to: "asha@home.example", attached: [] }]);
});
