import { type SiteDefinition, siteFormat } from "@repo/definition";
import type { CallAnswer, Json } from "@repo/definition/wire";
import { exports } from "cloudflare:workers";
import { expect, it } from "vitest";

import { openAsOwner, openSite, siteOf } from "../support/studio.ts";
import { openDeployer } from "./deployer.ts";

const definition: SiteDefinition = {
  format: siteFormat,
  name: "A theatre",
  timeZone: "Indian/Mauritius",
  languages: ["en"],
  collections: {},
  email: { from: "tickets@theatre.example" },
  payments: {
    currencies: { MUR: "kitepay" },
    providers: {
      kitepay: {
        title: "Kitepay",
        secrets: { KITEPAY_KEY: "Under Keys." },
        account: "KITEPAY_KEY",
        refunds: false,
        history: false,
      },
    },
  },
  pages: {},
  secrets: [],
  handlers: { events: [], jobs: [], actions: [], reports: [], workflows: [] },
};

it("simulates a provider by another author, with what it can and can't do", async () => {
  const { post } = await openDeployer();
  const prepared = await post("/deploy/prepare", JSON.stringify(definition));
  const { release } = await prepared.json<{ release: number }>();
  await post("/deploy/activate", JSON.stringify({ release }));
  const site = exports.default({ props: { door: "site", release } });
  const ask = async (call: string, input: Json) => {
    const body = JSON.stringify({
      call,
      input,
      visitor: null,
      extension: null,
      run: null,
      pressedBy: null,
      actor: "business",
    });
    const answer = await site.fetch(new Request("https://runtime/call", { method: "POST", body }));
    return answer.json<CallAnswer & { readonly ok: { id: string; url: string } }>();
  };

  const { ok: sale } = await ask("payments.start", {
    title: "Friend of the theatre",
    amount: { $money: [2000, "MUR"] },
    returnTo: "/thanks",
    cameFrom: "/",
    taxCode: null,
    times: null,
    metadata: {},
    buyer: { name: null, email: "asha@example.com", place: null },
    creates: null,
    opens: null,
    until: null,
    every: "month",
    first: null,
    for: null,
    once: null,
  });
  await post("/simulation/pay", JSON.stringify({ url: sale.url, outcome: "paid" }));
  expect(await ask("payments.get", { id: sale.id })).toMatchObject({
    ok: { status: "paid", subscription: { renewal: "by_link" } },
  });
});

it("tells a school who takes each renewal of Rs 1,500 and who gives money back", async () => {
  await openSite(
    siteOf({ payments: { currencies: { MUR: "mips", INR: "razorpay", GBP: "stripe" } } }),
  );
  const olga = await openAsOwner();
  expect(await olga.call("money.methods", {})).toMatchObject([
    { currency: "MUR", provider: "mIPS", renewals: { by: "buyer" }, refunds: false },
    {
      currency: "INR",
      provider: "Razorpay",
      renewals: {
        by: "pakshi",
        savesForNothing: false,
        most: { $money: [1_500_000, "INR"] },
        methods: ["card", "upi"],
      },
      refunds: true,
    },
    {
      currency: "GBP",
      provider: "Stripe",
      renewals: { by: "provider", savesForNothing: true },
      refunds: true,
    },
  ]);
});
