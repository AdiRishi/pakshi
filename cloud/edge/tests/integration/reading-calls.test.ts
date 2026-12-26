import { SiteCalls } from "@repo/kernel/contract";
import type { AnyOperations, Contract } from "@repo/module/contract";
import { isReading, staffNeedsOf } from "@repo/module/host";
import { expect, it } from "vitest";

import { live, openWalks } from "../walks.ts";

interface Contracts {
  readonly [name: string]: typeof SiteCalls | Contract<string, AnyOperations> | string;
}
/** Whatever a module says that somebody can ask of it, also a module that comes later. */
const contracts = import.meta.glob<Contracts>("../../../../modules/*/src/contract/**/*.ts", {
  eager: true,
});
/** Only the doors of Studio answer these. */
const onlyForStudio = ["sign_in", "staff"];
const all = [SiteCalls, ...Object.values(contracts).flatMap((one) => Object.values(one))];
const readingCalls = all.flatMap((one) => {
  if (one instanceof Object && "operations" in one)
    return onlyForStudio.includes(one.id)
      ? []
      : Object.entries(one.operations).flatMap(([name, { reads, who, waits }]) =>
          // The site has no way to one that is only for other modules. One that waits asks a bank, and
          // there is none here.
          reads && !who.modules && !waits ? [`${one.id}.${name}`] : [],
        );
  if (one instanceof Object && "requests" in one)
    return [...one.requests].flatMap(([name, call]) =>
      // The others are Studio's.
      isReading(call) && !staffNeedsOf(call) ? [name] : [],
    );
  return [];
});

const png =
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==";
const bookings = { collection: "bookings", language: null };
const issuer = {
  legalName: "Walks Ltd",
  legalForm: "",
  timeZone: "Europe/London",
  place: { line1: "", line2: "", city: "", region: "", postcode: "", country: "GB" },
  taxNumberName: "VAT",
  taxNumber: "",
  otherNumbers: [],
  footer: "",
  yearStarts: 1,
  invoiceFormat: "W",
  creditFormat: "C",
  width: 1,
  keepsFor: 6,
  isMain: true,
  collects: [],
};
const withFields = { include: [], withPrivate: true };
const firstPage = { limit: 10, cursor: null };
/** What each of them is asked for. A new one needs a line here. */
const inputs = (booking: string, account: string, file: string) => ({
  "access.has": { collection: "routes", id: "1", accountId: account },
  "access.holders": { collection: "routes", cursor: null },
  "access.list": { accountId: account },
  "accounts.current": {},
  "accounts.get": { by: { id: account } },
  "accounts.list": { search: null, limit: 10, cursor: null },
  "accounts.list_passkeys": { browser: { origin: "https://walks.example", reads: "en" } },
  "accounts.open": { id: account },
  "accounts.open_sign_in": {
    browser: { origin: "https://walks.example", reads: "en" },
    signingIn: null,
    waiting: null,
    returnTo: null,
  },
  "accounts.page": { where: {}, ...firstPage },
  "data.count": { ...bookings, where: {} },
  "data.find_moved": { path: "/old" },
  "data.get": { ...bookings, ...withFields, by: { id: booking } },
  "data.left": { collection: "bookings", place: {} },
  "data.list": { ...bookings, ...withFields, where: {}, orderBy: [], ...firstPage },
  "data.preview": {},
  "data.read_input": { fields: { name: { kind: "text" } }, values: { name: "Ana" }, files: {} },
  "data.say_why": { code: "full", problems: [], fields: [], inputs: [], id: "1", reads: "en" },
  "email.list": {},
  "email.logo": {},
  "email.open": { id: "payments.paid" },
  "email.preview": { id: "payments.paid", language: "en" },
  "email.standing": {},
  "forms.questions": { forms: ["questions"] },
  "invoices.country": { country: "GB" },
  "invoices.about": { source: "test", sourceId: "1" },
  "invoices.preview": { issuer, next: { invoice: null, credit_note: null } },
  "invoices.get": { id: "invoice" },
  "invoices.issuers": {},
  "invoices.list": { search: null, cursor: null, kind: null, issuer: null, days: null },
  "money.about": { about: { accountId: account } },
  "money.alerts": {},
  "money.export": { from: 0, until: 1 },
  "money.membership": { id: "membership" },
  "money.memberships": { search: null, cursor: null, show: "running" },
  "money.payment": { id: "payment" },
  "money.payments": { search: null, cursor: null, show: "all" },
  "money.prepare_record": { payment: "payment" },
  "forms.thanks": { form: "questions", language: "en" },
  "menus.get": { name: "main", language: null },
  "payments.all": { from: null, until: null, accountId: null, cursor: null },
  "payments.bills": { record: { bookings: booking } },
  "payments.get": { id: "1" },
  "payments.list": { record: { bookings: booking } },
  "payments.subscriptions": { accountId: account },
  "search.find": { words: "hill", in: null, limit: 5, languages: null },
  "search.like": { entry: { routes: "1" }, in: null, limit: 5, language: null },
  "shop.cart.get": { language: null },
  "shop.categories": { language: null },
  "shop.orders.get": { id: "1" },
  "shop.orders.mine": {},
  "shop.products.get": { by: { id: "1" }, language: null },
  "shop.products.list": { category: null, search: null, ...firstPage, language: null },
  "transcripts.look": { recording: file },
});

it.each(["live", "preview"] as const)(
  "changes nothing on the %s site with any call that is marked as reading",
  async (door) => {
    const walks = await openWalks();
    const body = new FormData();
    body.set("photo", new File([Uint8Array.fromBase64(png)], "hill.png", { type: "image/png" }));
    await walks.open(live, "/book", { method: "POST", body });
    await walks.signIn("asha@walks.example");
    await walks.addInvoice();
    await walks.addMembership();
    const before = await walks.readAll();
    const id = (table: string) => JSON.stringify(before[table]?.[0]?.["id"]).slice(1, -1);
    const asked = inputs(id("records_bookings"), id("accounts"), id("files"));
    expect(new Set(Object.keys(asked))).toEqual(new Set(readingCalls));
    // A refusal would mean that a handler stopped before it did what it does.
    for (const [call, input] of Object.entries(asked))
      expect([call, await walks.call(door, call, input)]).toEqual([
        call,
        { ok: expect.toBeOneOf([null, expect.anything()]) },
      ]);
    expect(await walks.readAll()).toEqual(before);
  },
);
