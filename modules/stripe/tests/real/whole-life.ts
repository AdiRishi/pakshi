/**
 * The whole life of a payment in Stripe's test mode, in under a minute. It needs a test key in
 * ~/.config/pakshi-test/stripe.env as STRIPE_TEST_SECRET_KEY, and prints no key.
 *
 *   pnpm compile && pnpm --filter @repo/stripe test:real
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { homedir } from "node:os";

import type { Charge, Checkout, SavedMethod, Webhook } from "@repo/payments/provider";
import * as Effect from "effect/Effect";
import * as Redacted from "effect/Redacted";
import * as Schema from "effect/Schema";

import { make } from "../../dist/index.js";

const file = readFileSync(`${homedir()}/.config/pakshi-test/stripe.env`, "utf8");
const key = /(?:sk|rk)_test_\w+/u.exec(file)?.[0];
if (key === undefined) throw new Error("There is no test key in ~/.config/pakshi-test/stripe.env.");

/** What Pakshi itself never asks Stripe for, such as the buyer's part. */
async function stripe(method: string, path: string, body?: Record<string, string>) {
  const response = await fetch(`https://api.stripe.com/v1/${path}`, {
    method,
    headers: { authorization: `Bearer ${key}` },
    body: body ? new URLSearchParams(body) : null,
  });
  const text = await response.text();
  assert.ok(response.ok, `${method} ${path}: ${text}`);
  return text;
}
const One = Schema.decodeUnknownSync(Schema.fromJsonString(Schema.Struct({ id: Schema.String })));
const Many = Schema.decodeUnknownSync(
  Schema.fromJsonString(
    Schema.Struct({
      data: Schema.Array(
        Schema.Struct({ id: Schema.String, url: Schema.optionalKey(Schema.String) }),
      ),
    }),
  ),
);
const Total = Schema.decodeUnknownSync(
  Schema.fromJsonString(Schema.Struct({ amount_total: Schema.Int })),
);

const { id: account } = One(await stripe("GET", "account"));
const settings = (secretKey: string) => ({
  STRIPE_ACCOUNT: Redacted.make(account),
  STRIPE_SECRET_KEY: Redacted.make(secretKey),
  STRIPE_WEBHOOK_SECRET: null,
});
const provider = make(settings(key));
const run = Effect.runPromise;
const started = Date.now();
const customers = new Set<string>();
const say = (what: string, answer: string) =>
  console.log(
    `${((Date.now() - started) / 1000).toFixed(1).padStart(5)} s  ${what.padEnd(58)} ${answer}`,
  );

const agreement = {
  every: "month",
  amount: { minorUnits: 1200, currency: "GBP" },
  most: { minorUnits: 1500, currency: "GBP" },
  description: "Choir membership, £12.00 a month until you cancel",
} as const;
const checkoutOf = (change: Partial<Checkout> = {}): Checkout => ({
  id: crypto.randomUUID(),
  amount: { minorUnits: 2000, currency: "GBP" },
  lines: [
    { title: "Printed map", amount: { minorUnits: 1750, currency: "GBP" } },
    { title: "Postage", amount: { minorUnits: 250, currency: "GBP" } },
  ],
  buyer: { email: "asha@home.example", name: "Asha Rao" },
  returnUrl: "https://walks.example/pakshi/pay/1",
  expiresAt: new Date(Date.now() + 35 * 60_000),
  language: "en-GB",
  agreement: null,
  reference: null,
  ...change,
});
const chargeOf = (method: SavedMethod): Charge => ({
  id: crypto.randomUUID(),
  amount: agreement.amount,
  description: agreement.description,
  method,
  buyer: { email: "asha@home.example", name: "Asha Rao" },
});

/**
 * The buyer types a test card into Stripe's page. Stripe's own command line does the same with this
 * request, which isn't documented: https://github.com/stripe/stripe-cli/tree/master/pkg/fixtures
 */
async function pay(checkout: Checkout, token: string) {
  const { entrance } = await run(provider.open(checkout));
  assert.equal(entrance.kind, "redirect");
  const session = entrance.kind === "redirect" && /cs_test_\w+/u.exec(entrance.url)?.[0];
  const { id: method } = One(
    await stripe("POST", "payment_methods", {
      type: "card",
      "card[token]": token,
      "billing_details[name]": "Asha Rao",
      "billing_details[email]": "asha@home.example",
      "billing_details[address][country]": "GB",
      "billing_details[address][postal_code]": "SW1A 1AA",
    }),
  );
  const answer = { payment_method: method };
  const { minorUnits } = checkout.amount;
  await stripe(
    "POST",
    `payment_pages/${session}/confirm`,
    minorUnits > 0 ? { ...answer, expected_amount: String(minorUnits) } : answer,
  );
}

async function buy(checkout: Checkout, token: string) {
  await pay(checkout, token);
  const standing = await run(provider.look(checkout));
  assert.equal(standing?.state, "paid");
  if (standing?.state !== "paid") throw new Error("unreachable");
  const customer = standing.method?.reference.split("/")[0];
  if (customer !== undefined) customers.add(customer);
  return standing;
}

async function membership() {
  const checkout = checkoutOf({ agreement });
  const first = await run(provider.open(checkout));
  assert.deepEqual(await run(provider.open(checkout)), first);
  assert.deepEqual(await run(provider.look(checkout)), { state: "open" });
  say("a checkout with two lines, opened twice", "the same page, open");
  const { reference, method } = await buy(checkout, "tok_visa");
  assert.ok(method);
  say("the buyer pays", `paid, ${method.label} is saved`);
  assert.equal((await run(provider.close(checkout))).state, "paid");
  say("closing it now", "paid, because the buyer was faster");

  const charge = chargeOf(method);
  assert.equal(await run(provider.lookCharge(charge)), null);
  const renewal = await run(provider.charge(charge));
  assert.equal(renewal.state, "paid");
  assert.deepEqual(await run(provider.charge(charge)), renewal);
  assert.deepEqual(await run(provider.lookCharge(charge)), renewal);
  const [customer] = method.reference.split("/");
  const { data } = Many(await stripe("GET", `payment_intents?customer=${customer}`));
  assert.equal(data.length, 2);
  say("a renewal without the buyer, asked for twice", "paid once");

  const refund = {
    id: crypto.randomUUID(),
    payment: reference,
    amount: { minorUnits: 500, currency: "GBP" },
  };
  assert.equal(await run(provider.lookRefund(refund)), null);
  const refunded = await run(provider.refund(refund));
  assert.equal(refunded.state, "done");
  assert.deepEqual(await run(provider.refund(refund)), refunded);
  await stripe("POST", "refunds", { payment_intent: reference, amount: "300" });
  const taken = await run(provider.takenBack(reference));
  assert.deepEqual(
    taken.map(({ amount }) => amount.minorUnits).sort((a, b) => a - b),
    [300, 500],
  );
  assert.ok(taken.some(({ id }) => id === refund.id));
  say("£5 refunded twice, and £3 in Stripe's dashboard", "£5 and £3 went back");
  assert.ok(provider.history);
  const { paid, takenBack } = await run(provider.history(new Date(started - 60_000)));
  assert.ok(takenBack.includes(reference));
  assert.deepEqual(
    paid.find(({ id }) => id === checkout.id),
    {
      id: checkout.id,
      reference: first.reference,
      payment: reference,
      amount: checkout.amount,
      email: checkout.buyer.email,
    },
  );
  assert.deepEqual(
    paid.find(({ id }) => id === charge.id),
    {
      id: charge.id,
      reference: null,
      payment: renewal.reference,
      amount: charge.amount,
      email: null,
    },
  );
  say("what happened since this began", "both payments, and that some money went back");
  const tooMuch = {
    ...refund,
    id: crypto.randomUUID(),
    amount: { minorUnits: 9900, currency: "GBP" },
  };
  const refusal = await run(Effect.flip(provider.refund(tooMuch)));
  assert.equal(refusal._tag, "ProviderRefused");
  say("refunding more than was paid", refusal.message);

  await run(provider.forget(method));
  await run(provider.forget(method));
  assert.equal((await run(provider.charge(chargeOf(method)))).state, "revoked");
  say("a renewal after the card is forgotten", "revoked");
}

async function declines() {
  const declined = async (token: string, state: string) => {
    const { method } = await buy(checkoutOf({ agreement }), "tok_visa");
    assert.ok(method);
    const [customer] = method.reference.split("/");
    const { id } = One(
      await stripe("POST", `payment_methods/${token}/attach`, { customer: customer ?? "" }),
    );
    const charge = chargeOf({ reference: `${customer}/${id}`, label: "Visa" });
    const standing = await run(provider.charge(charge));
    assert.equal(standing.state, state);
    assert.deepEqual(await run(provider.lookCharge(charge)), standing);
    return "reason" in standing
      ? `${state}: ${standing.reason.because}, ${standing.reason.said}`
      : state;
  };
  await Promise.all([
    declined("pm_card_chargeCustomerFail", "failed").then((answer) =>
      say("a renewal that the bank declines", answer),
    ),
    declined("pm_card_authenticationRequired", "needs_buyer").then((answer) =>
      say("a renewal that the bank wants the buyer for", answer),
    ),
  ]);
}

async function onlySaving() {
  const nothing = { minorUnits: 0, currency: "GBP" };
  const checkout = checkoutOf({ amount: nothing, lines: [], agreement });
  const { method } = await buy(checkout, "tok_mastercard");
  assert.ok(method);
  assert.equal((await run(provider.charge(chargeOf(method)))).state, "paid");
  say("a card saved for nothing, then charged", `paid with ${method.label}`);
}

async function dispute() {
  const { reference, method } = await buy(checkoutOf(), "tok_createDispute");
  assert.equal(method, null);
  let taken = await run(provider.takenBack(reference));
  // Stripe makes the dispute a moment after the payment.
  for (let tries = 0; tries < 15 && !taken.length; tries += 1) {
    await new Promise((resolve) => setTimeout(resolve, 1000));
    taken = await run(provider.takenBack(reference));
  }
  assert.deepEqual(
    taken.map(({ why, amount }) => [why, amount]),
    [["dispute", { minorUnits: 2000, currency: "GBP" }]],
  );
  say("a buyer who asks the bank for the money", "£20 went back in a dispute");
}

async function closing() {
  const checkout = checkoutOf();
  assert.equal(await run(provider.look(checkout)), null);
  await run(provider.open(checkout));
  const closed = await run(provider.close(checkout));
  assert.equal(closed.state, "failed");
  assert.equal((await run(Effect.flip(provider.open(checkout))))._tag, "ProviderRefused");
  say("closed before the buyer pays, then opened again", "closed, and Stripe's page stays closed");
}

async function currencies() {
  const opened = [];
  for (const [currency, minorUnits, expected] of [
    ["ISK", 500, 50000],
    ["UGX", 5000, 500000],
    ["HUF", 50_000, 50_000],
    ["JPY", 500, 500],
    ["IDR", 5_000_000, 5_000_000],
    ["MGA", 5000, 5000],
  ] as const) {
    const amount = { currency, minorUnits };
    const checkout = checkoutOf({ amount, lines: [{ title: "Printed map", amount }] });
    const { reference } = await run(provider.open(checkout));
    assert.ok(reference);
    try {
      const { amount_total } = Total(await stripe("GET", `checkout/sessions/${reference}`));
      assert.equal(amount_total, expected);
      opened.push(`${minorUnits} ${currency} = ${amount_total}`);
    } finally {
      await run(provider.close({ ...checkout, reference }));
    }
  }
  say("what Stripe calls our amounts", opened.join(", "));
  const amount = { minorUnits: 10, currency: "GBP" };
  const little = checkoutOf({ amount, lines: [{ title: "Pin", amount }] });
  const refusal = await run(Effect.flip(provider.open(little)));
  assert.equal(refusal._tag, "ProviderRefused");
  say("10 pence", refusal.message);
}

async function keys() {
  await run(provider.check);
  const refusal = await run(Effect.flip(make(settings("sk_test_wrong")).check));
  assert.ok(refusal._tag === "ProviderUnclear" && refusal.keyRefused);
  say("the right key, and a wrong one", `accepted, and "${refusal.message}"`);
}

async function notices() {
  const url = `https://walks.example/pakshi/payments/${crypto.randomUUID()}`;
  const before = `${url}/before`;
  const endpoints = new Set<string>();
  const connect = async (to: string, last: Webhook | null) => {
    const made = await run(provider.webhooks.connect(to, last));
    assert.ok(made);
    endpoints.add(made.id);
    return made;
  };
  try {
    const first = await connect(before, null);
    assert.deepEqual(await connect(url, first), { ...first, url });
    const { id } = await connect(url, null);
    const ours = async () => {
      const { data } = Many(await stripe("GET", "webhook_endpoints?limit=100"));
      return data
        .filter((endpoint) => endpoint.url?.startsWith(url))
        .map((endpoint) => endpoint.url);
    };
    assert.deepEqual(await ours(), [url]);
    await run(provider.webhooks.disconnect(id));
    await run(provider.webhooks.disconnect(id));
    assert.deepEqual(await ours(), []);
    say("three deployments and a new address", "one webhook, and none at the end");
  } finally {
    for (const id of endpoints) await run(provider.webhooks.disconnect(id));
  }
}

try {
  const results = await Promise.allSettled([
    membership(),
    declines(),
    onlySaving(),
    dispute(),
    closing(),
    currencies(),
    keys(),
    notices(),
  ]);
  for (const result of results) if (result.status === "rejected") throw result.reason;
  say("done", "everything as expected");
} finally {
  await Promise.all([...customers].map((customer) => stripe("DELETE", `customers/${customer}`)));
}
