import { AsyncLocalStorage } from "node:async_hooks";
import { once } from "node:events";
import { createServer, type IncomingMessage } from "node:http";
import { buffer } from "node:stream/consumers";

import { type Browser, chromium, type Page } from "@playwright/test";
import type { SiteDefinition } from "@repo/definition";
import { fromPakshi } from "@repo/definition/hosting";
import { runtimeWorker, startLocalRuntime, studioFiles } from "@repo/local";
import { createStaffClient } from "@repo/staff-client";
import handler from "@tanstack/react-start/server-entry";
import { createSiteWorker, endHandlers, startHandlers } from "pakshi/worker";
import { aroundAll, aroundEach } from "vitest";
import { z } from "zod";

import { site } from "../../../../src/site";

// These tests run in Node, without Pakshi's Vite plugin, which does this for a site.
startHandlers("src/handlers");
for (const load of Object.values(import.meta.glob("../../../../src/handlers/**/*.ts")))
  await load();
endHandlers("src/handlers");

type Json = z.core.util.JSONType;

const worker = createSiteWorker({ site, handler });

/** Browsers reach the site over HTTP, because Studio shows its pages. */
async function serveSite(cleanup: AsyncDisposableStack) {
  const server = createServer((incoming, outgoing) => {
    answer(incoming).then(
      async (response) => {
        outgoing.writeHead(response.status, [...response.headers].flat());
        outgoing.end(Buffer.from(await response.arrayBuffer()));
      },
      (error: Error) => outgoing.destroy(error),
    );
  });
  const answer = async (incoming: IncomingMessage) => {
    const { method = "GET", url = "/", headers } = incoming;
    const body = method === "GET" ? undefined : await buffer(incoming);
    const request = new Request(new URL(url, address), {
      method,
      headers: Object.entries(headers).map(([name, value]) => [name, String(value)]),
      body,
    });
    return worker.fetch(request, bindings);
  };
  server.listen(0, "localhost");
  cleanup.use(server);
  await once(server, "listening");
  const socket = server.address();
  if (!socket || typeof socket === "string") throw new Error("The school needs a TCP address.");
  const address = `http://localhost:${socket.port}`;
  const runtime = await startLocalRuntime({
    worker: await runtimeWorker(),
    studioFiles: studioFiles(),
    address,
    site: (request) => worker.fetch(request, bindings, fromPakshi),
  });
  cleanup.defer(() => runtime.stop());
  const bindings = { PAKSHI: { fetch: runtime.ask } };
  const response = await worker.fetch(
    new Request(`${address}/pakshi/definition`),
    bindings,
    fromPakshi,
  );
  const definition: SiteDefinition = await response.json();
  await runtime.use(definition);
  return { address, runtime, cleanup, definition };
}

let browser: Browser;
aroundAll(async (runSuite) => {
  browser = await chromium.launch();
  try {
    await runSuite();
  } finally {
    await browser.close();
  }
});

const schools = new AsyncLocalStorage<Awaited<ReturnType<typeof serveSite>>>();
aroundEach(async (runTest) => {
  await using cleanup = new AsyncDisposableStack();
  await schools.run(await serveSite(cleanup), runTest);
});

function school() {
  const current = schools.getStore();
  if (!current) throw new Error("Open the school inside a test.");
  return current;
}

export const staff = createStaffClient({
  send: (path, init) => school().runtime.askAsStaff(path, init),
});
export const emails = () => school().runtime.emails();
export const settle = () => school().runtime.settle();
export const advanceTo = (time: Date) => school().runtime.advanceTo(time);
export const stepTo = (time: Date) => school().runtime.stepTo(time);
export const pay: ReturnType<typeof school>["runtime"]["pay"] = (...args) =>
  school().runtime.pay(...args);

export const siteUrl = (path: string) => new URL(path, school().address).href;

/** What a visitor reads on a page of the site. */
export const visit = async (path: string) =>
  (await (await fetch(siteUrl(path))).text()).replaceAll(/<[^>]+>/gu, " ");

/** Somebody's browser, on a computer or a phone. */
export async function openBrowser(
  size = { width: 1280, height: 800 },
  { hasScripts = true } = {},
): Promise<Page> {
  const context = await browser.newContext({
    viewport: size,
    javaScriptEnabled: hasScripts,
    locale: "en-GB",
    timezoneId: "Europe/London",
  });
  school().cleanup.defer(() => context.close());
  context.setDefaultTimeout(10_000);
  return context.newPage();
}

/** Studio, as an owner who has signed in. */
export async function openStudio(size?: { width: number; height: number }) {
  const page = await openBrowser(size);
  await page.goto(school().runtime.studio);
  return page;
}

/**
 * Lets the Runtime do the next call of this name, and then ends the connection before Studio hears the
 * answer. With `before`, the request doesn't even arrive.
 */
export async function loseReply(page: Page, call: string, { before = false, about = "" } = {}) {
  let isLost = false;
  await page.route("**/staff/call", async (route) => {
    const body = route.request().postData() ?? "";
    if (isLost || !body.includes(`"call":"${call}"`) || !body.includes(about))
      return route.fallback();
    isLost = true;
    if (!before) await route.fetch();
    return route.abort("connectionreset");
  });
}

/**
 * Ends the connection of the next call of this name before the request arrives. Gives a function that
 * lets it arrive after all, as the same person sent it.
 */
export async function delayRequest(page: Page, call: string) {
  const sent = Promise.withResolvers<string>();
  let isTaken = false;
  await page.route("**/staff/call", async (route) => {
    const body = route.request().postData();
    if (isTaken || !body?.includes(`"call":"${call}"`)) return route.fallback();
    isTaken = true;
    sent.resolve(body);
    return route.abort("connectionreset");
  });
  const { runtime } = school();
  return async () => {
    const response = await runtime.askAsStaff("/staff/call", {
      method: "POST",
      body: await sent.promise,
    });
    return response.json();
  };
}

/** Gives a function that lets the answer of the next call of this name go on, once the Runtime has done it. */
export async function holdReply(page: Page, call: string) {
  const done = Promise.withResolvers<() => Promise<void>>();
  let isHeld = false;
  await page.route("**/staff/call", async (route) => {
    if (isHeld || !route.request().postData()?.includes(`"call":"${call}"`))
      return route.fallback();
    isHeld = true;
    const response = await route.fetch();
    done.resolve(() => route.fulfill({ response }));
  });
  return done.promise;
}

/** What Studio says for a moment in a corner. It is there twice, because screen readers hear a copy. */
export const messagesOn = (page: Page) => page.getByRole("region", { name: "Messages" });

/** Goes to a page through the menu, such as "News" in the group "Website". A short menu has no closed groups. */
export async function openPage(page: Page, ...names: readonly string[]) {
  const isPhone = (page.viewportSize()?.width ?? 0) < 768;
  if (isPhone) await page.getByRole("button", { name: "Menu" }).click();
  const menu = page.getByRole("navigation", { name: "Menu" });
  await menu.getByRole("link").first().waitFor();
  for (const [at, one] of names.entries()) {
    const name = new RegExp(`^${one}`, "u");
    if (at === names.length - 1) {
      await menu.getByRole("link", { name }).first().click();
      return;
    }
    const group = menu.getByRole("button", { name });
    if ((await group.count()) && (await group.getAttribute("aria-expanded")) === "false")
      await group.click();
  }
}

/** What a visitor sends with the form on the homepage. */
export async function sendEnquiry(values: { name: string; email: string; message: string }) {
  const form = new FormData();
  for (const [name, value] of Object.entries(values)) form.set(name, value);
  // Pakshi takes a form that is sent at once for a program.
  form.set("pakshi.waited", "9000");
  const response = await fetch(new URL("/pakshi/forms/enquiries", school().address), {
    method: "POST",
    body: form,
    headers: { Accept: "application/json" },
  });
  if (!response.ok) throw new Error(await response.text());
}

/** What the site's code asks the Runtime for: for somebody, or else for the business. */
async function call(
  call: string,
  input: Json,
  who: { readonly session?: string; readonly guest?: string } = {},
): Promise<Json> {
  const visitor = { session: null, guest: null, preview: null, address: null, ...who };
  const message = {
    call,
    input,
    visitor,
    extension: null,
    run: null,
    pressedBy: null,
    actor: Object.keys(who).length ? "visitor" : "business",
  };
  const response = await school().runtime.ask(
    new Request("https://runtime/call", { method: "POST", body: JSON.stringify(message) }),
  );
  const answer = await response.json();
  if (!response.ok || !("ok" in answer)) throw new Error(JSON.stringify(answer));
  return answer.ok;
}

/** A family signs up on the website. */
export const addPerson = (person: { email: string; name: string; phone?: string }) =>
  call("accounts.add", { person, invite: null });

export async function publish(
  collection: string,
  languages: readonly string[],
  values: Readonly<Record<string, Json>>,
  french?: Readonly<Record<string, Json>>,
  id: string = crypto.randomUUID(),
  before: string | null = null,
) {
  const entry = { collection, id, seo: null };
  let { revision } = await staff.call("content.save_draft", {
    ...entry,
    language: "en-GB",
    values,
    revision: before,
  });
  if (french)
    ({ revision } = await staff.call("content.save_draft", {
      ...entry,
      language: "fr",
      values: french,
      revision,
    }));
  await staff.call("content.publish", { collection, id, languages, revision });
  return id;
}

/** Staff publish a club that families can choose. */
export const addClub = () =>
  publish("clubs", ["en-GB", "fr"], {
    name: "Pottery",
    day: "Tuesday",
    teacher: "Mira",
    places: 20,
  });

/** Staff publish a guide for families, which can be below another one. */
export const addGuide = (title: string, parentId: string | null = null) =>
  publish("guides", ["en-GB", "fr"], { title, parentId });

/** One pixel. */
const picture =
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==";

const textOf = (text: string) => ({
  $text: {
    document: {
      type: "doc",
      content: [{ type: "paragraph", content: [{ type: "text", text }] }],
    },
    plain: text,
  },
});

/** Staff announce the spring fair on 1 May 2027, in both languages. */
export async function addFair() {
  const file = new File([Buffer.from(picture, "base64")], "fair.png", { type: "image/png" });
  const photo = await staff.upload(file, { accepts: { image: true, types: null, maxMb: null } });
  return publish(
    "articles",
    ["en-GB", "fr"],
    {
      title: "Spring fair",
      photo: { $image: { id: photo.id, alt: "The fair" } },
      kind: "Event",
      eventDate: "2027-05-01",
      body: textOf("Come and see us."),
    },
    { title: "Fête du printemps", body: textOf("Venez nous voir.") },
  );
}

export const millStreet = {
  legalName: "Mill Street Ltd",
  legalForm: "",
  place: {
    line1: "1 Mill Street",
    line2: "",
    city: "Leeds",
    region: "",
    postcode: "LS1 1AA",
    country: "GB",
  },
  taxNumberName: "VAT number",
  taxNumber: "GB123456789",
  otherNumbers: [],
  footer: "",
  timeZone: "Europe/London",
  yearStarts: 4,
  invoiceFormat: "MS-",
  creditFormat: "MSC-",
  width: 4,
  keepsFor: 6,
  isMain: true,
  collects: [
    { place: "GB", ratesOf: { country: "GB", region: "" }, goodsUpTo: null, taxNumber: null },
  ],
};

/** The live school has visits to its branches. The next release would open them by assignment only. */
export async function limitBranchVisits() {
  const { runtime, definition } = school();
  const branches = { made: "records", fields: { name: { kind: "text" } } } as const;
  const branchVisits = {
    made: "records",
    fields: { branchId: { kind: "reference", to: "branches" } },
  } as const;
  const withVisits = (visits: SiteDefinition["collections"][string]) => ({
    ...definition,
    collections: { ...definition.collections, branches, branchVisits: visits },
  });
  await runtime.use(withVisits(branchVisits));
  await staff.call("staff.me", {});
  await runtime.use(withVisits({ ...branchVisits, staffScope: "branchId" })).then(
    () => {
      throw new Error("The release went live without a review.");
    },
    () => undefined,
  );
}

export async function invoicePayments() {
  const { runtime, definition } = school();
  if (!definition.payments) throw new Error("The school needs payments.");
  await runtime.use({
    ...definition,
    payments: { ...definition.payments, tax: { name: "VAT", percent: 20 } },
  });
  await staff.call("invoices.save_issuer", {
    id: null,
    issuer: millStreet,
    next: { invoice: null, credit_note: null },
  });
}

/** Staff sell a jumper of the school in two sizes, by post. It gives the IDs of the sizes. */
export async function addJumper(
  title: string,
  stock: number,
  { price = 1800, postage = 395 } = {},
) {
  const [small, medium] = [crypto.randomUUID(), crypto.randomUUID()];
  const product = crypto.randomUUID();
  await staff.call("shop.set_prices", {
    changes: [small, medium].map((variant) => ({
      product,
      variant,
      price: { from: null, to: { $money: [price, "GBP"] } },
    })),
  });
  await publish(
    "shop/products",
    ["en-GB"],
    {
      title,
      variants: [
        { id: small, options: [{ name: "Size", value: "S" }] },
        { id: medium, options: [{ name: "Size", value: "M" }] },
      ],
    },
    undefined,
    product,
  );
  await staff.call("stock.count", {
    once: crypto.randomUUID(),
    changes: [small, medium].map((variant) => ({
      product,
      variant,
      revision: 0,
      from: 0,
      to: stock,
    })),
  });
  const known = (await staff.call("shop.deliveries", {})).find(({ id }) => id === "post");
  await staff.call("shop.save_delivery", {
    id: "post",
    revision: known?.revision ?? 0,
    name: { "en-GB": "Royal Mail" },
    help: {},
    goesTo: ["GB"],
    notTo: [],
    collects: false,
    price: { by: "order", price: { $money: [postage, "GBP"] } },
    freeFrom: null,
    notFor: [],
  });
  return { product, small, medium };
}

/** Somebody goes to the checkout with one of each of these. */
async function startCheckout(variants: readonly string[]) {
  const guest = crypto.randomUUID();
  const ask = (name: string, input: Json) => call(name, input, { guest });
  for (const variantId of variants)
    await ask("shop.cart.add", { language: "en-GB", variantId, quantity: 1, note: null });
  const { url } = z
    .object({ url: z.string() })
    .parse(await ask("shop.checkout", { language: "en-GB", cameFrom: "/" }));
  return { url, guest };
}

/** The page for the address, in the browser of whoever has these in their cart. */
export async function openCheckout(
  variants: readonly string[],
  options?: { readonly hasScripts: boolean },
) {
  const { url, guest } = await startCheckout(variants);
  const page = await openBrowser(undefined, options);
  await page.context().addCookies([{ name: "pakshi-guest", value: guest, url: school().address }]);
  await page.goto(url);
  return page;
}

/** Somebody orders one of each of these by post and pays. The simulated buyer is always the same. */
export async function order(variants: readonly string[]) {
  const { url } = await startCheckout(variants);
  await pay(url, "paid");
  await settle();
}

interface Sale {
  readonly title: string;
  readonly amount: number;
  readonly currency?: string;
  readonly buyer: { readonly name: string; readonly email: string };
  /** Signs in, for something that only somebody with an account can buy. */
  readonly account?: string;
  readonly creates?: Json;
  readonly opens?: Json;
  readonly every?: "month";
  readonly for?: Json;
  readonly once?: string;
}
const readStarted = (answer: Json) => z.object({ id: z.string(), url: z.string() }).parse(answer);

/** Somebody starts to buy something on the website. */
export async function startSale({ amount, currency = "GBP", buyer, account, ...sale }: Sale) {
  const answer = await call(
    "payments.start",
    {
      returnTo: "/",
      cameFrom: "/",
      taxCode: null,
      times: null,
      metadata: {},
      creates: null,
      opens: null,
      until: null,
      every: null,
      first: null,
      for: null,
      once: null,
      amount: { $money: [amount, currency] },
      buyer: { ...buyer, place: null },
      ...sale,
    },
    account === undefined ? {} : { session: await school().runtime.signIn(account) },
  );
  return readStarted(answer);
}

/** Somebody buys something on the website and pays it. */
export async function sell(sale: Sale) {
  const { id, url } = await startSale(sale);
  await pay(url, "paid");
  await settle();
  return id;
}
