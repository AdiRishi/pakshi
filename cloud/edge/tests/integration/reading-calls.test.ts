import type { AnyOperations, Contract } from "@repo/module/contract";
import { type AnyCalls, isForSite, isReading, staffNeedsOf } from "@repo/module/host";
import { assert, expect, it } from "vitest";

import { issuer, openWalks } from "../walks.ts";

interface Contracts {
  readonly [name: string]: Contract<string, AnyOperations> | AnyCalls | string;
}
/**
 * Whatever a module says that the site can ask of it, also a module that comes later. The folder
 * `staff` has what only answers a member of staff.
 */
const contracts = import.meta.glob<Contracts>("../../../../modules/*/src/contract/*.ts", {
  eager: true,
});
const all = Object.values(contracts).flatMap((one) => Object.values(one));
// These reads can wait for an external calculator, but this shop uses local rates.
const localTaxReads = {
  "orders.review_edit": {
    id: "order",
    revision: 0,
    changes: [{ line: "maps", variant: "laminated", quantity: 2 }],
    additions: [],
  },
  "orders.review_revision": { id: "order", revision: 0, line: "maps", variant: "laminated" },
  "pricing.readiness": {},
};
const readingCalls = all.flatMap((one) => {
  if (one instanceof Object && "operations" in one)
    return Object.entries(one.operations).flatMap(([name, { reads, who, waits }]) => {
      const call = `${one.id}.${name}`;
      return reads && isForSite(who) && (!waits || call in localTaxReads) ? [call] : [];
    });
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
const withFields = { include: [], withPrivate: true };
const firstPage = { limit: 10, cursor: null };
const until = Date.UTC(2100, 0);
const period = { from: 0, until };
const intervals = { steps: [0], until };
/** What each of them is asked for. A new one needs a line here. */
const inputs = (booking: string, account: string) => ({
  ...localTaxReads,
  "access.has": { collection: "routes", id: "1", accountId: account },
  "access.holders": { collection: "routes", cursor: null },
  "accounts.current": {},
  "accounts.get": { by: { id: account } },
  "accounts.list_passkeys": {},
  "accounts.open_sign_in": {
    browser: { origin: "https://walks.example", reads: "en" },
    signingIn: null,
    waiting: null,
    returnTo: null,
  },
  "accounts.page": { where: {}, ...firstPage },
  "catalogue.availability": { products: ["1"] },
  "couriers.of_order": { order: "order" },
  "data.count": { ...bookings, where: {} },
  "data.find_moved": { path: "/old" },
  "data.get": { ...bookings, ...withFields, by: { id: booking } },
  "data.left": { collection: "bookings", place: {} },
  "data.left_many": { collection: "bookings", places: [{}, {}] },
  "data.list": { ...bookings, ...withFields, where: {}, orderBy: [], ...firstPage },
  "data.preview": {},
  "data.read_input": { fields: { name: { kind: "text" } }, values: { name: "Ana" }, files: {} },
  "data.restore_id": {},
  "data.tally": {
    ...bookings,
    where: {},
    by: [{ part: "month", of: "createdAt" }],
    sum: null,
    withPrivate: true,
  },
  "data.say_why": { code: "full", problems: [], fields: [], inputs: [], id: "1", reads: "en" },
  "drafts.get": { collection: "routes", language: null, by: { id: "1" }, withPrivate: true },
  "drafts.list": {
    collection: "routes",
    language: null,
    where: {},
    orderBy: [],
    withPrivate: true,
    ...firstPage,
  },
  "forms.questions": { forms: ["questions"] },
  "forms.thanks": { form: "questions", language: "en" },
  "invoices.about": { source: "test", sourceId: "1" },
  "invoices.country": { country: "GB" },
  "invoices.get": { id: "invoice" },
  "invoices.issuer_history": { id: "walks" },
  "invoices.issuers": {},
  "invoices.list": { ...firstPage, search: null, kind: null, issuer: null, days: null },
  "invoices.preview": { issuer, next: { invoice: null, credit_note: null } },
  "orders.all": { status: null, limit: 10, cursor: null },
  "orders.funding": { id: "order" },
  "orders.drafts": { search: null, ...firstPage },
  "orders.draft": { id: "ef5d3237-7cc3-42ea-90db-e7f040590826" },
  "orders.draft_choices": { market: "default", language: "en", search: null, cursor: null },
  "orders.revisions": { id: "order" },
  "orders.get": { order: "1001" },
  "orders.refunds": { id: "cash" },
  "orders.claims": { id: "cash" },
  "orders.exchange_choices": { id: "cash", inspection: "inspection" },
  "orders.list": { show: "all", search: null, cursor: null },
  "orders.history": { person: "asha" },
  "orders.one": { id: "order" },
  "orders.price_of": {
    from: "shelf",
    id: "order",
    things: [{ line: "maps", quantity: 1, restock: true }],
  },
  "menus.get": { name: "main", language: null },
  "payments.all": { from: null, until: null, accountId: null, cursor: null },
  "payments.bills": { record: { bookings: booking } },
  "payments.get": { id: "1" },
  "payments.list": { record: { bookings: booking } },
  "payments.subscriptions": { accountId: account },
  "pricing.groups": {},
  "pricing.lists": {},
  "pricing.markets": {},
  "pricing.prices": { market: "default", products: ["1"] },
  "pricing.promotion": { id: "1" },
  "pricing.promotions": { search: "", cursor: null },
  "pricing.quote": { order: "order" },
  "pricing.variants": { market: "default", search: null, ...firstPage },
  "search.find": { mode: "fullText", words: "hill", in: null, limit: 5, languages: null },
  "search.like": { mode: "fullText", entry: { routes: "1" }, in: null, limit: 5, language: null },
  "shop.cart.get": { language: null },
  "shop.categories": { language: null },
  "shop.count_tagged": { tags: ["maps"] },
  "shop.deliveries": {},
  "shop.orders.get": { link: "1" },
  "shop.open_checkout": { checkout: "1", language: null, chosen: {}, from: null },
  "shop.orders.mine": {},
  "shop.products.get": { by: { id: "1" }, language: null },
  "shop.products.list": { category: null, search: null, ...firstPage, language: null },
  "shop.sales": period,
  "shop.sales_over_time": intervals,
  "shop.export_orders": period,
  "shop.export_sales": intervals,
  "shop.zones": {},
  "stock.commitments": { item: "1" },
  "stock.components": { variant: "1" },
  "stock.expected": { variant: "1" },
  "stock.history": { variant: "1", cursor: null },
  "stock.item": { item: "1" },
  "stock.items": { show: "all", search: null, ...firstPage },
  "stock.list": { show: "all", search: null, ...firstPage },
  "stock.locations": {},
  "stock.of": { products: ["1"] },
  "stock.reservations": { item: "1" },
  "stock.transfers": {},
  "taxes.country": { country: "GB" },
  "taxes.kinds": {},
  "taxes.of_order": { order: "order" },
  "taxes.places": {},
});

async function inspectReturnedMap(walks: Awaited<ReturnType<typeof openWalks>>) {
  const id = "cash";
  expect(await walks.call("orders.send", { id, tracking: null })).toHaveProperty("ok");
  expect(await walks.call("orders.report", { id, parcel: 1, state: "delivered" })).toHaveProperty(
    "ok",
  );
  const delivered = await walks.call("orders.get", { order: "1002" });
  assert("ok" in delivered && delivered.ok instanceof Object && "revision" in delivered.ok);
  const inspected = await walks.call("orders.inspect_return", {
    id,
    once: "inspection",
    revision: delivered.ok.revision,
    from: "buyer",
    parcel: 1,
    things: [{ line: "returned-map", quantity: 1, restock: true }],
  });
  expect(inspected).toMatchObject({ ok: { id: "inspection" } });
}

it("keeps site calls marked as reads free of SQLite writes", async () => {
  const walks = await openWalks();
  const body = new FormData();
  body.set("photo", new File([Uint8Array.fromBase64(png)], "hill.png", { type: "image/png" }));
  const booking = await walks.book(body);
  const account = await walks.signIn("asha@walks.example");
  await walks.addInvoice();
  await walks.addMembership();
  await walks.publishMaps();
  await walks.addOrders();
  const previous = await walks.writes();
  const stock = await walks.call("stock.count", {
    once: "maps",
    changes: [
      { product: "1", variant: "1", revision: 0, from: 0, to: 10 },
      { product: "1", variant: "laminated", revision: 0, from: 0, to: 10 },
    ],
  });
  expect(stock).toHaveProperty("ok");
  expect(await walks.writes()).toBeGreaterThan(previous);

  await inspectReturnedMap(walks);
  const before = await walks.writes();
  const asked = inputs(booking, account);
  expect(new Set(Object.keys(asked))).toEqual(new Set(readingCalls));
  // A refusal would mean that a handler stopped before it did what it does.
  for (const [call, input] of Object.entries(asked)) {
    const answer = await walks.call(call, input);
    expect({ call, answer }).toHaveProperty("answer.ok");
    expect({ call, writes: (await walks.writes()) - before }).toEqual({ call, writes: 0 });
  }
});

it("keeps both builds on their own menu during a release switch", async () => {
  const walks = await openWalks();
  const menu = (release: number) =>
    walks.call("menus.get", { name: "main", language: null }, release);
  const prepared = await walks.prepare({
    main: { label: "Main menu", default: [{ path: "/book", label: "Book a hike" }] },
  });
  expect(prepared).toEqual({ release: 2 });
  expect(await menu(1)).toMatchObject({ ok: [{ label: "Book a walk" }] });
  expect(await menu(2)).toMatchObject({ ok: [{ label: "Book a hike" }] });
  expect(await walks.activate(2)).toEqual({ live: 2 });
  expect(await menu(1)).toMatchObject({ ok: [{ label: "Book a walk" }] });
  expect(await menu(2)).toMatchObject({ ok: [{ label: "Book a hike" }] });
});
