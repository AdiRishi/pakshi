import { type SiteDefinition, siteFormat } from "@repo/definition";
import type { CallAnswer, Json } from "@repo/definition/wire";
import { exports } from "cloudflare:workers";
import { expect, it } from "vitest";

import { openDeployer } from "../integration/deployer.ts";
import { rows } from "../support/database.ts";

const definition: SiteDefinition = {
  format: siteFormat,
  name: "A site",
  timeZone: "Europe/London",
  languages: ["en"],
  collections: {
    bookings: { made: "records", fields: { name: { kind: "text" } }, capacity: [{ max: 1 }] },
  },
  email: { from: "hello@site.example" },
  payments: {
    currencies: { GBP: "stripe", MUR: "kitepay", EUR: "birdpay" },
    // By another author. Its code would run in the site.
    providers: {
      kitepay: {
        title: "Kitepay",
        secrets: { KITEPAY_KEY: "Under Keys." },
        account: "KITEPAY_KEY",
        refunds: true,
        history: false,
      },
      birdpay: {
        title: "Birdpay",
        secrets: { BIRDPAY_KEY: "Under Keys." },
        account: "BIRDPAY_KEY",
        refunds: true,
        history: false,
        notices: { thanks: "success" },
      },
    },
  },
  pages: {},
  secrets: [],
  handlers: { events: [], jobs: [], actions: [], reports: [], workflows: [] },
};

it("is online without its payment keys, starts no payment and holds no place", async () => {
  const { post } = await openDeployer();
  const prepared = await post("/deploy/prepare", JSON.stringify(definition));
  const { release } = await prepared.json<{ release: number }>();
  await post("/deploy/activate", JSON.stringify({ release }));

  const site = exports.default({ props: { door: "site", release } });
  const ask = async (call: string, input: Json, actor: "visitor" | "business" = "visitor") => {
    const visitor = { session: null, guest: "a browser", preview: null, address: null };
    const body = JSON.stringify({
      call,
      input,
      visitor,
      extension: null,
      run: null,
      pressedBy: null,
      actor,
    });
    const answer = await site.fetch(new Request("https://runtime/call", { method: "POST", body }));
    return answer.json<CallAnswer>();
  };
  const start = (currency: string) =>
    ask("payments.start", {
      title: "A place",
      amount: { $money: [2500, currency] },
      returnTo: "/booked",
      cameFrom: "/",
      taxCode: null,
      times: null,
      metadata: {},
      buyer: { name: null, email: "asha@example.com", place: null },
      creates: { bookings: [{ name: "Asha" }] },
      opens: null,
      until: null,
      every: null,
      first: null,
      for: null,
      once: null,
    });
  // This Runtime has STRIPE_ACCOUNT, and no other key.
  const refusedWith = (fix: string) => ({
    refused: expect.objectContaining({ code: "cannot_pay", fix: expect.stringContaining(fix) }),
  });
  expect(await start("GBP")).toEqual(refusedWith("Set STRIPE_SECRET_KEY with"));
  expect(await start("MUR")).toEqual(refusedWith("Set KITEPAY_KEY with"));
  const place = { collection: "bookings", place: {} };
  expect(await ask("data.left", place, "business")).toEqual({ ok: 1 });
});

it("asks the code in the site about a notice, with the key that the Runtime keeps", async () => {
  const { post } = await openDeployer();
  const prepared = await post("/deploy/prepare", JSON.stringify(definition));
  const { release } = await prepared.json<{ release: number }>();
  await post("/deploy/activate", JSON.stringify({ release }));
  const site = exports.default({ props: { door: "site", release } });
  const notify = async (body: string) => {
    const url = "https://site.example/pakshi/webhooks/birdpay";
    const answer = await site.fetch(new Request(url, { method: "POST", body }));
    return [answer.status, await answer.text()];
  };
  // `tests/site.mjs` has a provider that knows its key.
  expect(await notify("genuine")).toEqual([200, "success"]);
  expect(await notify("forged")).toEqual([400, "Wrong signature"]);
});

it("says which webhook stays at Stripe when the owner has taken the key back", async () => {
  const { post } = await openDeployer();
  const prepared = await post("/deploy/prepare", JSON.stringify(definition));
  await post("/deploy/activate", JSON.stringify(await prepared.json()));
  const url = "https://site.example/pakshi/webhooks/stripe";
  await rows(
    "INSERT INTO payments_webhooks (provider, account, id, url, secret) VALUES (?, ?, ?, ?, ?)",
    "stripe",
    "acct_1",
    "we_1",
    url,
    "whsec_1",
  );
  const answer = await post("/deploy/disconnect", "");
  expect(await answer.json()).toEqual({
    webhooks: [{ provider: "Stripe", account: "acct_1", url }],
  });
});
