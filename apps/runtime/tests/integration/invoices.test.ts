import { shopCollections } from "@repo/definition";
import { assert, expect, it } from "vitest";

import { orderSongbook, payForSongbook, stockSongbooks } from "../support/orders.ts";
import {
  askAsSite,
  openAsColleague,
  openAsOwner,
  openSite,
  settle,
  siteOf,
  withApp,
} from "../support/studio.ts";

const change = {
  id: null,
  issuer: {
    legalName: "Mill Street School Ltd",
    legalForm: "",
    place: {
      line1: "4 Mill Street",
      line2: "",
      city: "Leeds",
      region: "",
      postcode: "LS1 4AB",
      country: "GB",
    },
    taxNumberName: "VAT",
    taxNumber: "GB123456789",
    otherNumbers: [],
    footer: "",
    timeZone: "Europe/London",
    yearStarts: 4,
    invoiceFormat: "INV-",
    creditFormat: "CN-",
    width: 4,
    keepsFor: 6,
    isMain: true,
    collects: [],
  },
  next: { invoice: null, credit_note: null },
};

const buyer = {
  kind: "business",
  name: "Valley Riding School",
  place: change.issuer.place,
  taxNumber: null,
  otherNumbers: [],
} as const;

it("lets the business configure issuers without giving a payment reader or visitor that right", async () => {
  await openSite(
    siteOf({
      payments: { currencies: { GBP: "stripe" } },
      roles: { reader: { label: "Bookkeeper", can: ["payments.read"] } },
    }),
  );
  const owner = await openAsOwner();
  const reader = await openAsColleague(owner, "Helen", "reader");
  await expect(reader.call("invoices.save_issuer", change)).rejects.toMatchObject({
    code: "not_allowed",
  });
  await expect(reader.call("invoices.issuers", {})).rejects.toMatchObject({ code: "not_allowed" });
  await askAsSite("invoices.save_issuer", change, null, { guest: "visitor" });
  expect((await owner.call("invoices.issuers", {})).issuers).toEqual([]);
  const saved = await askAsSite("invoices.save_issuer", change, null);
  expect(await saved.json()).toMatchObject({ ok: { id: expect.any(String) } });
  const list = await askAsSite("invoices.issuers", {}, null);
  expect(await list.json()).toMatchObject({
    ok: { issuers: [{ legalName: "Mill Street School Ltd" }] },
  });
});

it("lets payment readers prepare corrections but requires recording permission and a code to issue them", async () => {
  await openSite(
    siteOf({
      payments: { currencies: { GBP: "stripe" }, tax: { name: "VAT", percent: 20 } },
      roles: {
        reader: { label: "Bookkeeper", can: ["payments.read"] },
        cashier: { label: "Cashier", can: ["payments.record"] },
      },
    }),
  );
  const owner = await openAsOwner();
  const reader = await openAsColleague(owner, "Helen", "reader");
  const cashier = await openAsColleague(owner, "Mira", "cashier");
  await owner.call("invoices.save_issuer", change);
  const { id: payment } = await owner.call("money.ask", {
    title: "Voice workshop",
    amount: { $money: [1200, "GBP"] },
    buyer: { name: "Asha", email: null },
    language: null,
    due: null,
    sends: false,
    once: "workshop",
  });
  await owner.call("money.record", {
    payment,
    way: "cash",
    day: new Date().toISOString().slice(0, 10),
    buyer: null,
  });
  await settle();

  const { number } = await reader.call("money.prepare_correction", { payment });
  const input = { payment, number, buyer, reason: "Bill the school", once: "employer" };
  const verifiedReader = await withApp(reader);
  await expect(verifiedReader.call("money.correct_invoice", input)).rejects.toMatchObject({
    code: "not_allowed",
  });
  expect(await reader.call("staff.me", {})).toMatchObject({ needsAuthenticator: false });
  expect(await cashier.call("staff.me", {})).toMatchObject({ needsAuthenticator: true });
  await expect(cashier.call("money.correct_invoice", input)).rejects.toMatchObject({
    code: "second_step",
  });
  const verified = await withApp(cashier);
  const fixed = await verified.call("money.correct_invoice", input);
  expect(await reader.call("money.prepare_correction", { payment })).toMatchObject({
    number: fixed.number,
    buyer,
  });
});

it("asks an order editor for a code before replacing a Shop invoice", async () => {
  const shop = { deliverTo: ["GB"], fields: {} };
  await openSite(
    siteOf({
      shop,
      collections: shopCollections(shop),
      payments: { currencies: { GBP: "stripe" } },
      roles: { desk: { label: "Desk", can: ["orders.edit"] } },
    }),
  );
  const owner = await openAsOwner();
  const editor = await openAsColleague(owner, "Mira", "desk");
  await owner.call("invoices.save_issuer", change);
  await stockSongbooks(owner);
  const { id, url } = await orderSongbook(owner, "Ines");
  await payForSongbook(url);

  const [original] = await editor.call("invoices.about", { source: "shop", sourceId: id });
  assert.isDefined(original);
  const input = { id, number: original.number, buyer, reason: "Bill the school", once: "school" };
  await expect(editor.call("orders.correct_invoice", input)).rejects.toMatchObject({
    code: "second_step",
  });
  const verified = await withApp(editor);
  const { invoice } = await verified.call("orders.correct_invoice", input);
  expect((await editor.call("invoices.get", { id: invoice.id })).document.buyer).toEqual(buyer);
});
