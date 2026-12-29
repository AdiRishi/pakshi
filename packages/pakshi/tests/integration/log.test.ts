import { AsyncLocalStorage } from "node:async_hooks";
import { createHmac } from "node:crypto";
import { inspect } from "node:util";

import { redirect } from "@tanstack/react-router";
import { action, defineSite, field, go, money, records } from "pakshi";
import { paymentProviderFrom } from "pakshi/extension";
import { createSiteWorker, serve } from "pakshi/worker";
import { aroundEach, beforeAll, expect, it } from "vitest";

import { inHandlers, openSite } from "../support/site-worker.ts";

const output = new AsyncLocalStorage<unknown[][]>();
aroundEach((run) => output.run([], run));
beforeAll(() => {
  const original = { error: console.error, warn: console.warn, info: console.info };
  const keep = (...args: unknown[]) => void output.getStore()?.push(args);
  Object.assign(console, { error: keep, warn: keep, info: keep });
  return () => void Object.assign(console, original);
});

const lines = () => output.getStore()!.flat();
const printed = () => inspect(output.getStore(), { depth: null, maxArrayLength: null });

const site = defineSite({
  name: "Saanjh",
  timeZone: "Europe/London",
  languages: ["en"],
  data: { notes: records({ fields: { text: field.text() } }) },
});

it("samples successful requests and always keeps failures", async () => {
  const { open } = openSite(site, {
    isOnline: true,
    pages: async ({ url }) => new Response(null, { status: url.endsWith("/lost") ? 404 : 200 }),
  });
  const ids = Array.from(
    { length: 60 },
    (_, index) => `af1cb49012f383${index.toString(16).padStart(2, "0")}`,
  );
  for (const id of ids) {
    const headers = { "Cf-Ray": `${id}-LHR` };
    await open("/", { headers });
    await open("/lost", { headers });
  }
  const kept = (status: number) =>
    lines().flatMap((line) =>
      line instanceof Object && "status" in line && line.status === status && "request" in line
        ? [line.request]
        : [],
    );
  expect(kept(404)).toEqual(ids);
  expect(kept(200).length).toBeGreaterThan(0);
  expect(kept(200).length).toBeLessThan(ids.length);
});

it("gives the visitor one reference for a render failure without logging their private link", async () => {
  const { open } = openSite(site, {
    isOnline: true,
    pages: async ({ url }) => {
      const error = new Error(`No booking for ${url}`);
      console.error("Error in renderToReadableStream:", error, { componentStack: "at Page" });
      throw error;
    },
  });
  const answered = await open("/bookings/a-private-key?words=asha", {
    headers: { "Cf-Ray": "8f2c41-LHR" },
  });
  expect(answered.status).toBe(500);
  const page = await answered.text();
  expect(page).toContain("8f2c41");
  expect(page + printed()).not.toMatch(/private-key|asha/u);
  expect(lines().filter((line) => line instanceof Object && "error" in line)).toMatchObject([
    { request: "8f2c41", error: "Error", level: "error" },
  ]);
  expect(lines()).toContainEqual(
    expect.objectContaining({ level: "info", door: "visitor", request: "8f2c41", status: 500 }),
  );
});

it.each(["local", "deployed"])(
  "identifies a failed payment provider without printing its key or buyer on a %s Worker",
  async (where) => {
    const company = paymentProviderFrom<"GBP">({
      id: "kitepay",
      about: {
        title: "Kitepay",
        account: "KITEPAY_MERCHANT",
        secrets: { KITEPAY_MERCHANT: "Merchant number", KITEPAY_KEY: "API key" },
        refunds: false,
        history: false,
      },
      async answer({ secrets }: { secrets: { KITEPAY_KEY: string } }) {
        const cause = new TypeError("Connection lost for asha@school.example");
        throw new Error(`No reply using ${secrets.KITEPAY_KEY}`, { cause });
      },
    });
    const school = defineSite({
      name: "School",
      timeZone: "Europe/London",
      languages: ["en"],
      data: {},
      email: { from: "desk@school.example" },
      payments: { currencies: { GBP: company } },
    });
    const { handle } = openSite(school, { isOnline: where === "deployed" });
    const handler = "provider:payments.kitepay";
    const result = await handle(handler, {
      question: { ask: "check", about: null },
      secrets: { KITEPAY_MERCHANT: "school", KITEPAY_KEY: "sample-kite-key" },
    });
    expect(result).toHaveProperty("failed");
    expect(printed()).not.toMatch(/sample-kite-key|asha@school/u);
    expect(lines()).toContainEqual(
      expect.objectContaining({
        level: "error",
        request: expect.any(String),
        handler,
        error: "Error < TypeError",
        at: expect.arrayContaining([expect.any(String)]),
      }),
    );
  },
);

it("distinguishes an unexplained outage from a planned closure", async () => {
  const headers = { "Retry-After": "60" };
  const { open } = openSite(site, {
    isOnline: true,
    pages: async (request) =>
      new Response("Not now", { status: 503, ...(request.url.endsWith("/closed") && { headers }) }),
  });
  await open("/", { headers: { "Cf-Ray": "1122-LHR" } });
  await open("/closed", { headers: { "Cf-Ray": "3344-LHR" } });
  expect(lines()).toContainEqual(
    expect.objectContaining({ request: "1122", level: "error", status: 503 }),
  );
  expect(lines()).toContainEqual(
    expect.objectContaining({ request: "3344", level: "info", status: 503 }),
  );
});

const asha = "asha@home.example";
const refusal = { _tag: "Refusal", code: "invalid", message: `notes.text is "${asha}".` };
const read = () => site.system.data.notes.list({ limit: 1 });

it.each([
  { error: "SyntaxError", run: () => JSON.parse(asha) },
  {
    error: "RangeError",
    run: () => new Intl.NumberFormat("en", { style: "currency", currency: asha }),
  },
  {
    error: "Error",
    run: () => {
      throw new Error(JSON.stringify([{ input: asha }]));
    },
  },
  {
    error: "UnknownName",
    run: () =>
      site.system.data.notes.create({ text: "Hello", ...Object.fromEntries([[asha, "1"]]) }),
  },
  { error: "Refusal", run: read },
  {
    error: "Error < Refusal",
    run: () =>
      read().catch((cause: Error) => {
        throw new Error(`It wasn't saved: ${cause.message}`, { cause });
      }),
  },
])("reports $error without printing the submitted address", async ({ error, run }) => {
  const { open } = openSite(site, {
    isOnline: true,
    answer: () => ({ refused: refusal }),
    pages: async () => {
      await run();
      return new Response();
    },
  });
  expect((await open("/")).status).toBe(500);
  expect(lines()).toContainEqual(
    expect.objectContaining({
      level: "error",
      error,
      ...(error === "Refusal" && { code: "invalid" }),
    }),
  );
  expect(printed()).not.toContain(asha);
});

it("keeps the developer's local console output while protecting renderer errors", async () => {
  const { open } = openSite(site, {
    pages: async () => {
      console.error("Stock sync failed", new Error("Warehouse offline"));
      console.warn("Error in renderToReadableStream:", new Error(`Cannot render ${asha}`));
      return new Response("Stock unavailable");
    },
  });
  await open("/stock");
  expect(printed()).toContain("Stock sync failed");
  expect(printed()).toContain("Warehouse offline");
  expect(printed()).not.toContain(asha);
  expect(lines()).toContainEqual(expect.objectContaining({ level: "warn", error: "Error" }));
});

it("keeps a deployed console error traceable without its label or message", async () => {
  const { open } = openSite(site, {
    isOnline: true,
    pages: async () => {
      console.warn(`Stock sync for ${asha}`, new Error("Supplier refused sample-key"));
      return new Response("Stock unavailable");
    },
  });
  await open("/stock", { headers: { "Cf-Ray": "cafe-LHR" } });
  expect(lines()).toContainEqual(
    expect.objectContaining({ level: "warn", request: "cafe", error: "Error" }),
  );
  expect(printed()).not.toMatch(/asha@home|sample-key/u);
});

it.each(["local", "deployed"])(
  "gives the %s operator the missing secret instructions and the visitor only a reference",
  async (where) => {
    const school = defineSite({
      name: "School",
      timeZone: "Europe/London",
      languages: ["en"],
      secrets: ["POSTAGE_KEY"],
      data: {},
    });
    const book = action(() => Boolean(school.secrets.POSTAGE_KEY));
    const { visit } = openSite(school, {
      isOnline: where === "deployed",
      answer: ({ input }) => ({
        message:
          input instanceof Object && "id" in input && typeof input.id === "string"
            ? `Error ${input.id}`
            : "",
        fields: {},
      }),
    });
    // SAFETY: The site's action carries the server metadata that serve reads.
    const { result } = await visit(() => serve(book as never, undefined), "", "/book", {
      "Cf-Ray": "4ace-LHR",
    });
    expect(result).toMatchObject({ answer: { ok: false, code: "failed", message: "Error 4ace" } });
    expect(JSON.stringify(result)).not.toContain("POSTAGE_KEY");
    expect(lines()).toContainEqual(
      expect.objectContaining({
        request: "4ace",
        message: expect.stringMatching(/POSTAGE_KEY.*\.dev\.vars.*secret set/u),
      }),
    );
  },
);

it("explains how to redirect an action without printing the destination", async () => {
  const book = action(() => {
    throw redirect({ href: `/bookings?email=${asha}` });
  });
  const { visit } = openSite(site, { isOnline: true });
  const { result } = await visit(() => book());
  expect(result).toMatchObject({ ok: false, code: "failed" });
  expect(lines()).toContainEqual(
    expect.objectContaining({ message: expect.stringContaining("return go(") }),
  );
  expect(printed()).not.toContain(asha);
});

it("identifies an unawaited nested read without printing the buyer's field name", async () => {
  const report = action(() => ({ [asha]: Promise.resolve("confirmed") }));
  const { visit } = openSite(site, { isOnline: true });
  const { result } = await visit(() => report());
  expect(result).toMatchObject({ ok: false, code: "failed" });
  expect(lines()).toContainEqual(
    expect.objectContaining({ message: expect.stringMatching(/promise.*await/iu) }),
  );
  expect(printed()).not.toContain(asha);
});

it.each(["local", "deployed"])(
  "tells the %s app owner how to bind PAKSHI when an action cannot reach the Runtime",
  async (where) => {
    const save = action(() => site.system.data.notes.create({ text: asha }));
    const worker = createSiteWorker({
      site,
      handler: {
        // SAFETY: The site's action carries the server metadata that serve reads.
        fetch: async () => Response.json(await serve(save as never, undefined)),
      },
    });
    const request = new Request("https://school.example/save", {
      method: "POST",
      headers: { "CF-Ray": "da7a-LHR" },
    });
    const env = where === "deployed" ? { VERSION: { id: "v1" } } : {};
    // @ts-expect-error An app can omit the required binding in its deployment configuration.
    const response = await worker.fetch(request, env);
    const answer = await response.json();
    expect(answer).toMatchObject({
      answer: { ok: false, code: "failed", message: expect.stringContaining("da7a") },
    });
    expect(JSON.stringify(answer)).not.toContain("PAKSHI");
    expect(lines()).toContainEqual(
      expect.objectContaining({
        request: "da7a",
        message: expect.stringMatching(/PAKSHI.*services/u),
      }),
    );
    expect(printed()).not.toContain(asha);
  },
);

it("identifies a missing WORKFLOWS binding when a visitor asks for a reminder", async () => {
  const school = defineSite({
    name: "School",
    timeZone: "Europe/London",
    languages: ["en"],
    data: {},
  });
  const reminder = inHandlers(() =>
    school.workflow("reminder", {
      input: { email: field.text() },
      run: async () => {},
    }),
  );
  const request = action(() => reminder.start({ email: asha }, { id: "lesson" }));
  const { visit } = openSite(school, { isOnline: true });
  const { result } = await visit(() => request());
  expect(result).toMatchObject({ ok: false, code: "failed" });
  expect(lines()).toContainEqual(
    expect.objectContaining({ message: expect.stringContaining("WORKFLOWS") }),
  );
  expect(printed()).not.toContain(asha);
});

it("reports the Runtime transport failure without printing its message or cause", async () => {
  const { visit } = openSite(site, {
    isOnline: true,
    runtime: async () => {
      throw new Error("No reply using sample-transport-key", { cause: new TypeError(asha) });
    },
  });
  const save = action(() => site.system.data.notes.create({ text: asha }));
  const { result } = await visit(() => save());
  expect(result).toMatchObject({ ok: false, code: "failed" });
  expect(lines()).toContainEqual(
    expect.objectContaining({ error: "RuntimeUnreachable < Error < TypeError" }),
  );
  expect(printed() + JSON.stringify(result)).not.toMatch(/sample-transport-key|asha@home/u);
});

it.each([
  {
    problem: "disabled payments",
    submit: action(() => site.payments),
    advice: /payments.*currencies/u,
  },
  {
    problem: "an invalid destination",
    submit: action(() => go(`mailto:${asha}`)),
    advice: /go\(\).*https/u,
  },
  {
    problem: "an amount used as text",
    // oxlint-disable-next-line typescript/no-base-to-string -- A JavaScript site can interpolate an amount directly.
    submit: action(() => String(money(12, "GBP"))),
    advice: /price\.text/u,
  },
  {
    problem: "an asynchronous batch",
    // @ts-expect-error A plain JavaScript site can pass an asynchronous writer.
    submit: action(() => site.system.batch(async () => {})),
    advice: /batch.*async/u,
  },
])("shows the operator how to correct $problem", async ({ submit, advice }) => {
  const { visit } = openSite(site, { isOnline: true });
  const { result } = await visit(async () => submit());
  expect(result).toMatchObject({ ok: false, code: "failed" });
  expect(lines()).toContainEqual(
    expect.objectContaining({ message: expect.stringMatching(advice) }),
  );
  expect(printed()).not.toContain(asha);
});

it("explains how to use uploads in workflows without logging the file or workflow name", async () => {
  const school = defineSite({
    name: "School",
    timeZone: "Europe/London",
    languages: ["en"],
    data: {},
  });
  const review = inHandlers(() =>
    school.workflow("review-portfolio", {
      input: { portfolio: field.file() },
      run: async () => {},
    }),
  );
  const portfolio = new File(["private artwork"], `${asha}.pdf`, { type: "application/pdf" });
  const submit = action(() => review.start({ portfolio }, { id: asha }));
  const { visit } = openSite(school, { isOnline: true });
  const { result } = await visit(() => submit());
  expect(result).toMatchObject({ ok: false, code: "failed" });
  expect(lines()).toContainEqual(
    expect.objectContaining({
      level: "error",
      message: expect.stringMatching(/save.*record first/iu),
    }),
  );
  expect(printed() + JSON.stringify(result)).not.toMatch(
    /review-portfolio|asha@home|private artwork/u,
  );
  await expect(openSite(school).visit(() => submit())).rejects.toThrow(/review-portfolio/u);
});

it.each([
  { problem: "a misplaced message ID", age: 0, advice: /ID.*once/u },
  { problem: "a stale signature", age: 360, advice: /signature.*five minutes/u },
])("explains $problem without logging the webhook contents", async ({ age, advice }) => {
  const school = defineSite({
    name: "School",
    timeZone: "Europe/London",
    languages: ["en"],
    secrets: ["PAYMENTS_KEY"],
    data: {},
  });
  inHandlers(() => {
    school.webhook("payments", {
      signedWith: { as: "stripe", secret: "PAYMENTS_KEY" },
      once: { field: "event.id" },
      run: () => {},
    });
  });
  const key = "whsec_sample";
  const { open } = openSite(school, { isOnline: true, secrets: { PAYMENTS_KEY: key } });
  const body = JSON.stringify({
    id: "evt_private",
    type: "customer.created",
    data: { object: { email: asha } },
  });
  const at = Math.floor(Date.now() / 1000) - age;
  const signature = createHmac("sha256", key).update(`${at}.${body}`).digest("hex");
  const response = await open("/pakshi/hooks/payments", {
    method: "POST",
    headers: { "Stripe-Signature": `t=${at},v1=${signature}`, "Content-Type": "application/json" },
    body,
  });
  expect(response.status).toBe(400);
  expect(lines()).toContainEqual(
    expect.objectContaining({
      level: "warn",
      handler: "webhook:payments",
      message: expect.stringMatching(advice),
    }),
  );
  const reported = printed() + (await response.text());
  expect(reported).not.toMatch(/evt_private|asha@home|whsec_sample/u);
  expect(reported).not.toContain(signature);
});
