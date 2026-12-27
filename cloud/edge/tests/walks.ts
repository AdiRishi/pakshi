import { fromPakshi, newDeployerKey } from "@repo/definition/hosting";
import { type CallAnswer, type Json } from "@repo/definition/wire";
import { env, exports } from "cloudflare:workers";
import { content, defineSite, field, form, money, records } from "pakshi";
import { createSiteWorker, endHandlers, startHandlers } from "pakshi/worker";
import { expect, vi } from "vitest";

import { scriptNames } from "../src/names.ts";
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
  search: { routes: ["title"] },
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
startHandlers("walks.ts");
const remind = site.workflow("remind", { input: { name: field.text() }, run: async () => {} });
endHandlers("walks.ts");

/** Does what a page of the site is for, and gives its text. */
async function doWhat(request: Request) {
  const { pathname } = new URL(request.url);
  switch (pathname) {
    case "/": {
      const bookings = await site.system.data.bookings.all();
      return bookings.map(({ name, photo }) => `${name} ${photo?.url ?? "without a photo"}`).join();
    }
    case "/me":
      return (await site.accounts.current())?.email ?? "nobody";
    case "/often":
      await site.rateLimit("often", { times: 1, per: "hour", for: "everybody" });
      return "Welcome";
    case "/book": {
      const photo = (await request.formData()).get("photo");
      const booking = { name: "Asha", ...(photo instanceof File && { photo }) };
      await site.system.data.bookings.create(booking);
      break;
    }
    case "/email":
      await site.system.email.send({ to: "asha@walks.example", subject: "Hello", text: "Hello" });
      break;
    case "/remind":
      await remind.start({ name: "Asha" }, { id: "asha" });
      break;
    case "/pay":
      await site.payments.start({ amount: money(5, "GBP"), title: "A walk", returnTo: "/" });
      break;
    case "/join":
      await site.system.accounts.add({ email: "asha@walks.example" });
      break;
  }
  return "Done";
}

/** As TanStack Start does with a page, and with a redirect that it throws. */
async function answer(request: Request) {
  try {
    return new Response(`<html lang="en"><body>${await doWhat(request)}</body></html>`, {
      headers: { "Content-Type": "text/html" },
    });
  } catch (thrown) {
    if (thrown instanceof Response) return thrown;
    throw thrown;
  }
}
const worker = createSiteWorker({ site, handler: { fetch: answer } });

export const [live, preview] = ["walks.sites.example", "walks--0123456789ab.sites.example"];

/** Gives orders to the live Runtime, as a deployment does. */
async function openDeployer() {
  const { key, file } = await newDeployerKey(Date.now());
  await env.FILES.put(file, "");
  return async <Answer = { readonly url?: string }>(order: string, body: string) => {
    const runtime = env.RUNTIMES.get(scriptNames.runtime(env.INSTALLATION, "walks"));
    const answer = await runtime.fetch(`https://walks--studio.sites.example/deploy/${order}`, {
      method: "POST",
      headers: { Authorization: `Bearer ${key}`, "Content-Type": "application/json" },
      body,
    });
    if (!answer.ok) throw new Error(await answer.text());
    if (answer.status === 204) return null;
    return answer.json<Answer>();
  };
}

async function readDefinition() {
  const bindings = { PAKSHI: { fetch: async () => new Response() } };
  const asked = new Request("https://site/pakshi/definition");
  return (await worker.fetch(asked, bindings, fromPakshi)).text();
}

type Order = Awaited<ReturnType<typeof openDeployer>>;

/** Every row of every table of the project. */
async function readAll(order: Order) {
  const ask = (batch: readonly { readonly sql: string }[]) =>
    order<Json[][][]>("database", JSON.stringify({ batch })).then((rows) => rows ?? []);
  // Without the tables in which SQLite keeps the words of the search itself, which are bytes.
  const [names = []] = await ask([
    {
      sql: "SELECT name FROM pragma_table_list WHERE type IN ('table', 'virtual') AND schema = 'main' AND name NOT LIKE '\\_cf%' ESCAPE '\\' AND name NOT LIKE 'sqlite\\_%' ESCAPE '\\'",
    },
  ]);
  const tables = names.flat().map(String);
  const columns = await ask(
    tables.map((name) => ({ sql: `SELECT name FROM pragma_table_info('${name}')` })),
  );
  const all = await ask(tables.map((name) => ({ sql: `SELECT * FROM "${name}"` })));
  return Object.fromEntries(
    tables.map((name, table) => [
      name,
      all[table]?.map((row) =>
        Object.fromEntries(row.map((value, column) => [columns[table]?.[column]?.[0], value])),
      ),
    ]),
  );
}

/** Lets the project do what a new release brings, and then nothing more by itself. */
async function letItRest(order: Order) {
  await vi.waitFor(
    async () => {
      const due =
        "SELECT id FROM pakshi_jobs WHERE state = 'running' OR (state = 'waiting' AND attempts = 0)";
      expect(await order("database", JSON.stringify({ batch: [{ sql: due }] }))).toEqual([[]]);
    },
    { timeout: 10_000 },
  );
  await order("rest", "");
}

const nowhere = { line1: "", line2: "", city: "", region: "", postcode: "", country: "GB" };
/** An invoice without lines, because only modules can issue a real one. */
const invoice = {
  id: "invoice",
  once: "test:1",
  secret: "secret",
  source: "test",
  sourceId: "1",
  issuerId: "walks",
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
    seller: {
      legalName: "Walks Ltd",
      legalForm: "",
      place: nowhere,
      taxNumberName: "VAT",
      taxNumber: "",
      otherNumbers: [],
      footer: "",
    },
    buyer: { name: "Asha", place: null, taxNumber: null },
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
              currency, net, gross, content, is_late, registering)
            VALUES ('invoice', 'test:1', 'secret', 'invoice', 'walks', 'W', 1, 'W1', 'test', '1', 0,
              '2026-12-26', '2100-01-01', 'Walks Ltd', 'Asha', 'GBP', 0, 0, ?, 0, 0)`,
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
              paid_until, last_payment, created_at)
            VALUES ('membership', 'two', 'Walks', 500, 'GBP', 'year', '{}', 'en', '/', 'active', 0,
              0, 1, 0, 0, 'payment', 0)`,
        },
      ],
    }),
  );

/** Two maps that somebody has bought, and that wait to be sent. */
const addOrder = (order: Order) =>
  order(
    "database",
    JSON.stringify({
      batch: [
        {
          sql: `INSERT INTO shop_orders (id, secret, link, number, status, language, return_to, came_from,
              currency, updated_at, placed_at, paid_at, released_at, paid_once)
            VALUES ('order', 'three', 'four', 1001, 'placed', 'en', '/', '/', 'GBP', 0, 0, 0, 0, 1)`,
        },
        {
          sql: `INSERT INTO shop_order_lines (id, order_id, position, kind, title, options, note,
              quantity, price, amount, discount, value, taxes, unbilled_value, unbilled_taxes, to_send)
            VALUES ('maps', 'order', 0, 'item', 'Map', '{}', '', 2, 500, 1000, 0, 1000, '[]', 1000,
              '[]', 2)`,
        },
      ],
    }),
  );

/** The project "walks" with release 1 online, and release 2 as its preview. */
export async function openWalks() {
  const order = await openDeployer();
  const definition = await readDefinition();
  await order("prepare", definition);
  await order("activate", JSON.stringify({ release: 1 }));
  await order("prepare", definition);
  await letItRest(order);
  const PAKSHI = {
    live: exports.ToRuntime({ props: { project: "walks", release: 1 } }),
    preview: exports.PreviewToRuntime({ props: { project: "walks", release: 2 } }),
  };
  const edge = {
    ...env,
    SITES_DOMAIN: "sites.example",
    SITES: fakeNamespace({
      walks: (request) => worker.fetch(request, { PAKSHI: PAKSHI.live }),
    }),
    PREVIEWS: fakeNamespace({
      "walks--0123456789ab": (request) =>
        worker.fetch(request, { PAKSHI: PAKSHI.preview, PREVIEW: "1" }),
    }),
  };
  const ask = (host: string, path = "/", init?: RequestInit) =>
    // A request that comes from outside leaves redirects to the browser.
    visit(
      new Request<unknown, {}>(new URL(path, `https://${host}`), { redirect: "manual", ...init }),
      edge,
    );
  return {
    /** What the preview's own code can ask, whatever Pakshi would let it. */
    askRuntime: (path: string, init?: RequestInit) =>
      PAKSHI.preview.fetch(new Request(`https://runtime${path}`, init)),
    /** One call of the code of the live site, or of its preview. */
    async call(site: keyof typeof PAKSHI, call: string, input: Json) {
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
      return (await PAKSHI[site].fetch(request)).json<CallAnswer>();
    },
    open: ask,
    /** The cookies of somebody who has signed in on the live site. */
    async signIn(email: string) {
      const { url = "" } = (await order("sign-in", JSON.stringify({ email }))) ?? {};
      const { searchParams } = new URL(url);
      const { headers } = await ask(live, "/pakshi/sign-in/code", {
        method: "POST",
        headers: { Origin: `https://${live}` },
        body: new URLSearchParams(searchParams),
      });
      return headers.getSetCookie().map((cookie) => cookie.split(";")[0]);
    },
    /** Its ID is "invoice". */
    addInvoice: () => addInvoice(order),
    /** Its ID is "membership", and that of its payment "payment". */
    addMembership: () => addMembership(order),
    /** Its ID is "order", and that of its line "maps". */
    addOrder: () => addOrder(order),
    /** Everything that is in the project's database. */
    readAll: () => readAll(order),
  };
}
