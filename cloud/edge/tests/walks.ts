import { productsCollection, type SiteDefinition } from "@repo/definition";
import {
  fromPakshi,
  newDeployerKey,
  nights,
  quoted,
  siteObjectName,
} from "@repo/definition/hosting";
import { type CallAnswer, type Json } from "@repo/definition/wire";
import { createStaffClient } from "@repo/staff-client";
import { firstOwnerInvitation } from "@repo/testing/first-owner";
import { env, exports } from "cloudflare:workers";
import { content, defineSite, field, form, records } from "pakshi";
import { createSiteWorker } from "pakshi/worker";
import { assert, expect } from "vitest";

import { visit } from "../src/visitors.ts";
import { fakeNamespace } from "./namespace.ts";

const site = defineSite({
  name: "Walks",
  timeZone: "Europe/London",
  languages: ["en"],
  email: { from: "hello@walks.example" },
  accounts: { join: "anyone" },
  payments: { currencies: { GBP: "stripe" } },
  shop: { deliverTo: ["GB"] },
  search: { routes: { title: "fullText" } },
  menus: { main: { label: "Main menu", default: [{ path: "/book", label: "Book a walk" }] } },
  data: {
    bookings: records({
      fields: { name: field.text(), photo: field.image({ optional: true }) },
      capacity: { max: 100 },
    }),
    routes: content({ fields: { title: field.text() } }),
    letters: records({ owned: true, whenAccountDeleted: "delete", fields: { text: field.text() } }),
    questions: form({ fields: { question: field.text() } }),
  },
});

const worker = createSiteWorker({
  site,
  handler: {
    async fetch(request) {
      if (new URL(request.url).pathname === "/me") {
        const account = await site.accounts.current();
        return account ? new Response(account.id) : new Response(null, { status: 401 });
      }
      if (new URL(request.url).pathname === "/buy") {
        await site.shop.cart.add("1");
        return new Response((await site.shop.checkout.start()).url);
      }
      const photo = (await request.formData()).get("photo");
      const booking = await site.system.data.bookings.create({
        name: "Asha",
        ...(photo instanceof File && { photo }),
      });
      return new Response(booking.id);
    },
  },
});

const live = "walks.sites.example";
const studio = "https://walks--studio.sites.example";

/** Gives orders to the live Runtime, as a deployment does. */
async function openDeployer() {
  const { key, file } = await newDeployerKey(Date.now());
  await env.FILES.put(file, "");
  return async <Answer = { readonly url?: string }>(order: string, body: string) => {
    const runtime = env.RUNTIMES.get("try-walks--pakshi");
    const answer = await runtime.fetch(`${studio}/deploy/${order}`, {
      method: "POST",
      headers: { Authorization: `Bearer ${key}`, "Content-Type": "application/json" },
      body,
    });
    if (!answer.ok)
      throw new Error(`/deploy/${order} failed (${answer.status}): ${await answer.text()}`);
    if (answer.status === 204) return null;
    return answer.json<Answer>();
  };
}

async function readDefinition() {
  const bindings = { PAKSHI: { fetch: async () => new Response() } };
  const asked = new Request("https://site/pakshi/definition");
  return (await worker.fetch(asked, bindings, fromPakshi)).json<SiteDefinition>();
}

type Order = Awaited<ReturnType<typeof openDeployer>>;

/** Replay only the bookings from the published snapshot into the empty collection. */
async function restoreBookings(order: Order) {
  const { objects } = await env.FILES.list({ prefix: nights });
  const marker = objects.find(({ key }) =>
    /^\d{4}-\d{2}-\d{2}\.json$/u.test(key.slice(nights.length)),
  );
  assert.isDefined(marker);
  const file = async (key: string) => {
    const object = await env.FILES.get(key);
    assert.isNotNull(object);
    return object;
  };
  const { id, pages } = await (await file(marker.key)).json<{ id: string; pages: number }>();
  const folder = marker.key.slice(0, -5) + "/" + id + "/";
  const header = await file(folder + "database.json");
  const { tables } = await header.json<{ tables: { name: string; columns: string[] }[] }>();
  for (let page = 0; page < pages; page++) {
    const records = await (await file(folder + "records/" + page)).text();
    for (const line of records.split("\n").filter(Boolean)) {
      const [index, params]: [number, (string | number | null)[]] = JSON.parse(line);
      const table = tables[index];
      if (table?.name !== "records_bookings") continue;
      const sql = `INSERT INTO ${quoted(table.name)} (${table.columns.join(",")}) VALUES (${params.map(() => "?").join(",")})`;
      await order("database", JSON.stringify({ batch: [{ sql, params }] }));
    }
  }
}

const seller = {
  legalName: "Walks Ltd",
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
  taxNumber: "",
  otherNumbers: [],
  footer: "",
};
export const issuer = {
  ...seller,
  timeZone: "Europe/London",
  yearStarts: 4,
  invoiceFormat: "W",
  creditFormat: "C",
  width: 1,
  keepsFor: 6,
  isMain: true,
  collects: [],
} satisfies Parameters<typeof site.system.invoices.saveIssuer>[0]["issuer"];

/** An invoice without lines, because only modules can issue a real one. */
const invoice = {
  id: "invoice",
  once: "test:1",
  secret: "secret",
  source: "test",
  sourceId: "1",
  issuer: { ...issuer, id: "walks" },
  prefix: "W",
  count: 1,
  issuedAt: 0,
  keepUntil: "2100-01-01",
  document: {
    kind: "invoice",
    number: "W1",
    issuedOn: "2026-12-26",
    suppliedOn: "2026-12-26",
    currency: "GBP",
    language: "en",
    seller,
    buyer: { kind: "individual", name: "Asha", place: null },
    place: { country: "GB", region: "" },
    corrects: [],
    lines: [],
    net: 0,
    taxes: [],
    gross: 0,
  },
  written: {
    language: "en",
    direction: "ltr",
    paper: "A4",
    title: "Invoice",
    asInLaw: null,
    number: "W1",
    seller: { name: "Walks Ltd", lines: [] },
    facts: [],
    buyer: null,
    columns: [],
    rows: [],
    totals: [],
    gross: ["Total", "£0.00"],
    reasons: [],
    footer: "",
    registered: { label: "Registered", code: "Code" },
  },
};
const addInvoice = (order: Order) =>
  order(
    "database",
    JSON.stringify({
      batch: [
        {
          sql: `INSERT INTO invoices_documents (id, once, secret, kind, issuer_id, prefix, count,
              number, source, source_id, issued_at, issued_on, keep_until, issuer_name, buyer_name,
              currency, net, gross, content, is_late)
            VALUES ('invoice', 'test:1', 'secret', 'invoice', 'walks', 'W', 1, 'W1', 'test', '1', 0,
              '2026-12-26', '2100-01-01', 'Walks Ltd', 'Asha', 'GBP', 0, 0, ?, 0)`,
          params: [JSON.stringify(invoice)],
        },
      ],
    }),
  );

/** A membership and its first payment, because nobody here has the keys to pay one. */
const addMembership = (order: Order) =>
  order(
    "database",
    JSON.stringify({
      batch: [
        {
          sql: `INSERT INTO payments (id, terms, secret, title, price, amount, currency, every, creates,
              metadata, return_to, came_from, language, state, subscription_id, created_at, paid_at)
            VALUES ('payment', 'payment', 'one', 'Walks', 500, 500, 'GBP', 'year', '[]', '{}', '/', '/', 'en',
              'paid', 'membership', 0, 0)`,
        },
        {
          sql: `INSERT INTO payments_subscriptions (id, secret, title, price, currency, every,
              metadata, language, return_to, state, starts_at, counted_from, periods, paid_from,
              paid_until, last_payment, created_at, schedule_unsettled)
            VALUES ('membership', 'two', 'Walks', 500, 'GBP', 'year', '{}', 'en', '/', 'active', 0,
              0, 1, 0, 0, 'payment', 0, 0)`,
        },
      ],
    }),
  );

async function openOwner(order: Order) {
  const invitation = await order<Json>(
    "first-owner",
    JSON.stringify({ email: "ada@walks.example", hosted: null, replace: null }),
  );
  const url = await firstOwnerInvitation(studio, invitation, (sql, ...params) =>
    order<Json>("database", JSON.stringify({ batch: [{ sql, params }] })),
  );
  const runtime = env.RUNTIMES.get("try-walks--pakshi");
  let cookie = "";
  const owner = createStaffClient({
    async send(path, init) {
      const headers = { Origin: studio, Cookie: cookie };
      const response = await runtime.fetch(studio + path, { ...init, headers });
      const cookies = response.headers.getSetCookie();
      if (cookies.length) cookie = cookies.map((one) => one.split(";")[0]).join("; ");
      return response;
    },
  });
  await owner.signIn("sign_in.accept_invitation", {
    token: new URL(url).hash.slice(1),
    name: "Ada",
    password: "correct horse battery",
    getsEmails: false,
  });
  return owner;
}

async function publishMaps(order: Order) {
  const run = crypto.randomUUID();
  const variants = [
    { id: "1", options: [{ name: "Finish", value: "Paper" }] },
    { id: "laminated", options: [{ name: "Finish", value: "Laminated" }] },
  ];
  const entry = {
    id: "1",
    languages: [
      {
        language: "en",
        values: { title: "Map", variants },
        seo: { title: null, description: null },
        oldPaths: [],
      },
    ],
    prices: variants.map(({ id }) => ({
      variant: id,
      price: { $money: [500, "GBP"] },
      recommended: null,
    })),
  };
  const collection = productsCollection;
  const input = { run, collection, entries: [{ entry, source: "maps" }] };
  const saved = await order<CallAnswer>(
    "staff/call",
    JSON.stringify({ call: "import.save", input }),
  );
  expect(saved).toMatchObject({ ok: [null] });
  const owner = await openOwner(order);
  const map = { collection, id: entry.id };
  const { state } = await owner.call("content.open", map);
  assert(state);
  await owner.call("content.publish", { ...map, languages: ["en"], revision: state.revision });
}

/** A draft, a prepaid order and a separate order for cash on delivery. */
const addOrders = (order: Order) =>
  order(
    "database",
    JSON.stringify({
      batch: [
        {
          sql: `INSERT INTO shop_orders (id, secret, link, status, language, return_to, came_from, currency,
              updated_at, staff_draft, name, email, country, delivery_id)
            VALUES ('ef5d3237-7cc3-42ea-90db-e7f040590826', 'five', 'six', 'draft', 'en', '/', '/', 'GBP',
              0, 1, 'Asha', 'asha@walks.example', 'GB', 'post')`,
        },
        {
          sql: `INSERT INTO shop_orders (id, secret, link, number, status, language, return_to, came_from,
              currency, updated_at, placed_at, paid_at, released_at, paid_once, quote_id, quoted_at, tax_terms,
              pay_by, person_id, name, email)
            VALUES ('order', 'three', 'four', 1001, 'placed', 'en', '/', '/', 'GBP', 0, 0, 0, 0, 1,
              'map-quote', 0, '{"calculator":{"kind":"pakshi","goodsNet":null},"on":null,"seller":null,"registration":null,"destination":null}',
              'online', 'asha', 'Asha', 'asha@walks.example'),
              ('cash', 'seven', 'eight', 1002, 'placed', 'en', '/', '/', 'GBP', 0, 0, NULL, 0, 0,
              'cash-quote', 0, '{"calculator":{"kind":"pakshi","goodsNet":null},"on":null,"seller":null,"registration":null,"destination":null}',
              'cash', 'asha', 'Asha', 'asha@walks.example')`,
        },
        {
          sql: `INSERT INTO shop_order_lines (id, order_id, position, kind, product, variant, title, options, note,
              quantity, price, amount, discount, value, taxes, unbilled_value, unbilled_taxes, to_send)
            VALUES ('maps', 'order', 0, 'item', '1', '1', 'Map', '{"Finish":"Paper"}', '',
              2, 500, 1000, 0, 1000, '[]', 1000, '[]', 2),
              ('returned-map', 'cash', 0, 'item', '1', '1', 'Map', '{"Finish":"Paper"}', '',
              1, 500, 500, 0, 500, '[]', 500, '[]', 1)`,
        },
        {
          sql: `INSERT INTO shop_order_sales (order_id, quote_id, quoted_at, market, currency,
              promotion_discount, issuer_id, tax_terms, lines)
            SELECT o.id, o.quote_id, o.quoted_at, o.market, o.currency, o.promotion_discount,
              o.issuer_id, o.tax_terms, json_array(json_object(
                'id', l.id, 'position', l.position, 'kind', l.kind, 'product', l.product,
                'variant', l.variant, 'title', l.title, 'options', json(l.options), 'sku', l.sku,
                'hs_code', l.hs_code, 'list_id', l.list_id, 'quoted_waiting', l.quoted_waiting,
                'quoted_comes_on', l.quoted_comes_on, 'tax_class', l.tax_class, 'tax_rate', l.tax_rate,
                'quantity', l.quantity, 'price', l.price, 'amount', l.amount, 'discount', l.discount,
                'value', l.value, 'exchange_value', l.exchange_value, 'taxes', json(l.taxes), 'no_tax', l.no_tax))
            FROM shop_orders o JOIN shop_order_lines l ON l.order_id = o.id
            WHERE o.id IN ('order', 'cash')`,
        },
        {
          sql: `INSERT INTO shop_order_components (order_id, variant, item, units)
            VALUES ('order', '1', '1', 1), ('cash', '1', '1', 1)`,
        },
      ],
    }),
  );

/** The project "walks" with release 1 online. */
export async function openWalks(pilot?: RateLimit) {
  const order = await openDeployer();
  const definition = await readDefinition();
  await order("prepare", JSON.stringify(definition));
  await order("activate", JSON.stringify({ release: 1 }));
  await order("rest", "");
  // Rest stops new jobs, but the alarm scheduled at activation still writes to SQLite.
  await env.RUNTIMES.cancelAlarm(siteObjectName);
  const runtime = (release: number) => exports.ToRuntime({ props: { project: "walks", release } });
  const edge = {
    ...env,
    ...(pilot && { TRAFFIC: "pilot" as const, LIVE_BURST: pilot }),
    SITES_DOMAIN: "sites.example",
    SITES: fakeNamespace({
      "try-walks": (request) => worker.fetch(request, { PAKSHI: runtime(1) }),
    }),
    PREVIEWS: fakeNamespace({}),
  };
  const ask = (path: string, init?: RequestInit) =>
    // A request that comes from outside leaves redirects to the browser.
    visit(
      new Request<unknown, {}>(new URL(path, `https://${live}`), { redirect: "manual", ...init }),
      edge,
    );
  return {
    ask,
    prepare: (menus: SiteDefinition["menus"]) =>
      order<{ release: number }>("prepare", JSON.stringify({ ...definition, menus })),
    activate: (release: number) => order<{ live: number }>("activate", JSON.stringify({ release })),
    async call(call: string, input: Json, release = 1) {
      const visitor = { session: null, guest: "a guest", preview: null, address: null };
      const body = JSON.stringify({
        call,
        input,
        visitor,
        extension: null,
        run: null,
        pressedBy: null,
        actor: "business",
      });
      const request = new Request("https://runtime/call", { method: "POST", body });
      return (await runtime(release).fetch(request)).json<CallAnswer>();
    },
    async book(body: FormData) {
      const response = await ask("/book", { method: "POST", body });
      expect(response.status).toBe(200);
      return response.text();
    },
    clearBookings: () =>
      order("database", JSON.stringify({ batch: [{ sql: "DELETE FROM records_bookings" }] })),
    restoreBookings: () => restoreBookings(order),
    async signIn(email: string) {
      const { url = "" } = (await order("sign-in", JSON.stringify({ email }))) ?? {};
      const { searchParams } = new URL(url);
      const { headers } = await ask("/pakshi/sign-in/code", {
        method: "POST",
        headers: { Origin: `https://${live}` },
        body: new URLSearchParams(searchParams),
      });
      const cookie = headers
        .getSetCookie()
        .map((one) => one.split(";")[0])
        .join("; ");
      const response = await ask("/me", { headers: { cookie } });
      expect(response.status).toBe(200);
      return response.text();
    },
    /** Its ID is "invoice". */
    addInvoice: () => addInvoice(order),
    /** Its ID is "membership", and that of its payment "payment". */
    addMembership: () => addMembership(order),
    publishMaps: () => publishMaps(order),
    addOrders: () => addOrders(order),
    async writes() {
      const rows = await order<[[[number]]]>(
        "database",
        JSON.stringify({
          batch: [{ sql: "SELECT total_changes()" }],
        }),
      );
      if (!rows) throw new Error("Missing SQLite write count");
      return rows[0][0][0];
    },
  };
}
