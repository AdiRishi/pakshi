import { type SiteDefinition, siteFormat } from "@repo/definition";
import { type DeployerPurpose, newDeployerKey } from "@repo/definition/hosting";
import type { CallAnswer, Json } from "@repo/definition/wire";
import { env, exports } from "cloudflare:workers";
import { assert, expect, it } from "vitest";

import { openDeployer, withKey } from "../integration/deployer.ts";
import { rows } from "../support/database.ts";
import { bindStorage } from "../support/storage.ts";
import { openSite, studioAddress } from "../support/studio.ts";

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
  const release = await openSite(definition);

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
  const release = await openSite(definition);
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
  await openSite(definition);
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

const photoDigest = "d4e24d749a4fe2f161af2de913c0402b04e3ae287dafd0f9dbfa4a5c56c69285";
const photoUpload = `/deploy/file?key=files%2Fsecret&sha256=${photoDigest}`;

it("refuses to restore a hosted original without storage accounting", async () => {
  const { put } = await openDeployer("https://runtime", "restore");
  expect((await put(photoUpload, "a photo")).status).toBe(422);
  expect(await env.FILES.head("files/secret")).toBeNull();
});

it("limits hosted backup operations to the purpose of the deploy key", async () => {
  bindStorage(7);
  const bucket = env.DEPLOYERS;
  assert.isDefined(bucket);
  const { key, file } = await newDeployerKey(Date.now());
  await env.FILES.put(file, "");
  const known = await openDeployer();
  expect((await known.put(photoUpload, "a photo")).status).toBe(200);
  expect((await withKey(key).get(photoUpload)).status).toBe(404);

  const email = JSON.stringify({
    email: "me@example.com",
    replace: null,
    hosted: { studio: "https://studio.example", ownership: 0 },
  });
  const statusesFor = async (
    purpose: DeployerPurpose,
    now = Date.now(),
    change = (key: string) => key,
  ) => {
    const { key, file } = await newDeployerKey(now, purpose);
    await bucket.put(file, "");
    const { get, post, put } = withKey(change(key));
    const answers = [
      await get(photoUpload),
      await put(photoUpload, "a photo"),
      await post("/deploy/first-owner", email),
    ];
    return answers.map(({ status }) => status);
  };
  expect(await statusesFor("import")).toEqual([404, 404, 404]);
  expect(await statusesFor("backup")).toEqual([200, 404, 404]);
  expect(await statusesFor("erasures")).toEqual([404, 404, 404]);
  expect(await statusesFor("restore")).toEqual([404, 200, 404]);
  await openSite(definition);
  expect(await statusesFor("restore")).toEqual([404, 422, 404]);
  expect(await statusesFor("everything")).toEqual([200, 200, 200]);
  const nothing = [404, 404, 404];
  expect(await statusesFor("everything", Date.now() - 16 * 60_000)).toEqual(nothing);
  const widen = (key: string) => key.replace("backup", "everything");
  expect(await statusesFor("backup", Date.now(), widen)).toEqual(nothing);
});

it("refuses preview invitations on a live site", async () => {
  await openSite(definition);
  const { post } = await openDeployer();
  expect(
    (await post("/deploy/preview-studio", JSON.stringify({ email: "me@example.com" }))).status,
  ).toBe(422);
});

it("checks the Studio address even before the first release is prepared", async () => {
  const { post } = await openDeployer();
  const transfer = (studio: string) =>
    post("/deploy/studio-ownership", JSON.stringify({ studio, ownership: 1 }));
  expect((await transfer("https://another.example")).status).toBe(422);
  expect((await transfer(studioAddress)).status).toBe(204);
});

it("keeps the new ownership generation when a prepared site changes hands before going live", async () => {
  const { post } = await openDeployer();
  const hosted = (ownership: number) => ({ studio: studioAddress, ownership });
  expect((await post("/deploy/prepare", JSON.stringify(definition))).status).toBe(200);
  expect((await post("/deploy/studio-ownership", JSON.stringify(hosted(1)))).status).toBe(204);
  expect((await post("/deploy/studio-ownership", JSON.stringify(hosted(0)))).status).toBe(422);

  await openSite(definition);
  const invite = (ownership: number) =>
    post(
      "/deploy/first-owner",
      JSON.stringify({ email: "olga@example.com", hosted: hosted(ownership), replace: null }),
    );
  expect((await invite(0)).status).toBe(422);
  expect(await (await invite(1)).json()).toMatchObject({ status: "queued" });
});

it("accepts only the current hosted site and generation and never hands out its invitation", async () => {
  await openSite(definition);
  const { post } = await openDeployer();
  const studio = "https://studio.example";
  const invite = (hosted: { studio: string; ownership: number } | null) =>
    post(
      "/deploy/first-owner",
      JSON.stringify({ email: "olga@example.com", hosted, replace: null }),
    );
  expect((await invite(null)).status).toBe(422);
  expect((await invite({ studio: "https://another.example", ownership: 0 })).status).toBe(422);
  const result = await (await invite({ studio, ownership: 0 })).json();
  expect(result).toMatchObject({ status: "queued" });
  expect(result).not.toHaveProperty("url");
  expect(
    (await post("/deploy/studio-ownership", JSON.stringify({ studio, ownership: 1 }))).status,
  ).toBe(204);
  expect((await invite({ studio, ownership: 0 })).status).toBe(422);
  expect(await (await invite({ studio, ownership: 1 })).json()).toMatchObject({ status: "queued" });
});
