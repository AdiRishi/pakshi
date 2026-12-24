import { expect, it } from "@effect/vitest";
import mips from "@pakshi/mips-runtime";
import razorpay from "@pakshi/razorpay-runtime";
import stripe from "@pakshi/stripe-runtime";
import { RefundingMerchant } from "@repo/store-fixture";
import { Effect } from "effect";
import { TestClock } from "effect/testing";

import { offers, ready, recording, storefront, type Settings } from "../storefront.ts";

const { audio, library, map } = offers;
const both = { currencies: ["GBP"], presentations: ["hosted", "embedded"], refunds: true };
const stripeKeys = {
  PAKSHI_STRIPE_MERCHANT: "acct_walks",
  PAKSHI_STRIPE_SECRET_KEY: "sk_test_walks",
  PAKSHI_STRIPE_WEBHOOK_SECRET: "whsec_walks",
  PAKSHI_STRIPE_PUBLISHABLE_KEY: "pk_test_walks",
};
const razorpayKeys = {
  PAKSHI_RAZORPAY_MERCHANT: "acc_walks",
  PAKSHI_RAZORPAY_KEY_ID: "rzp_test_walks",
  PAKSHI_RAZORPAY_KEY_SECRET: "key",
  PAKSHI_RAZORPAY_WEBHOOK_SECRET: "webhook",
};
const mipsKeys = {
  PAKSHI_MIPS_API_ORIGIN: "https://api.mips.mu",
  PAKSHI_MIPS_PAYMENT_ORIGIN: "https://go.mips.mu",
  PAKSHI_MIPS_MERCHANT: "merchant",
  PAKSHI_MIPS_ENTITY_ID: "entity",
  PAKSHI_MIPS_OPERATOR_ID: "operator",
  PAKSHI_MIPS_OPERATOR_PASSWORD: "operator-password",
  PAKSHI_MIPS_USERNAME: "walks",
  PAKSHI_MIPS_PASSWORD: "password",
  PAKSHI_MIPS_SALT: "salt",
  PAKSHI_MIPS_CIPHER_KEY: "cipher",
};
const withStripe = { merchants: [], providers: [{ module: stripe, options: both }] };
const withRazorpay = { merchants: [], providers: [{ module: razorpay, options: both }] };
const withMips = {
  merchants: [],
  providers: [
    {
      module: mips,
      options: { currencies: ["MUR"], orderAmountUnit: "major", useOrderLink: false },
    },
  ],
};

/** The settings of an older account next to the ones of the current account. */
const withOlder = (keys: Readonly<Record<string, string>>, merchant: string) => ({
  ...keys,
  ...Object.fromEntries(
    Object.entries(keys).map(([name, value]) => [
      name.replace(/^PAKSHI_[A-Z]+_/u, "$&OLD_"),
      name.endsWith("_MERCHANT") ? merchant : value,
    ]),
  ),
});

const refused: readonly [string, Settings, string][] = [
  [
    "a recording without Access",
    { features: [], offers: { "harbour-audio": audio } },
    'The offer "harbour-audio" grants access. Enable Access with @pakshi/access.',
  ],
  [
    "a pass without Subscriptions",
    { features: ["customers", "access"], offers: { "library-monthly": library } },
    'The offer "library-monthly" sells a pass. Enable Subscriptions with @pakshi/subscriptions.',
  ],
  [
    "a recording without Auth or Access",
    { signIn: false, features: [], offers: { "harbour-audio": audio } },
    'The offer "harbour-audio" grants access. Enable Auth with @pakshi/auth and Access with @pakshi/access.',
  ],
  [
    "a map without Orders",
    { features: [], offers: { "printed-map": map } },
    'The offer "printed-map" is something to collect. Enable Orders with @pakshi/orders.',
  ],
  [
    "an offer in a tax class without a rate",
    { offers: { "printed-map": { ...map, taxClass: "zero" } } },
    'The offer "printed-map" has no rate for the tax class "zero".',
  ],
  [
    "a live shop without a provider",
    { merchants: [] },
    'Choose who takes payments, such as checkout({ providers: ["stripe"] }), in pakshi.config.ts.',
  ],
  [
    "an embedded form for the test merchant",
    { simulated: true, presentation: "embedded" },
    'The test merchant needs presentation: "hosted".',
  ],
  [
    "a live Stripe key",
    { ...withStripe, secrets: { ...stripeKeys, PAKSHI_STRIPE_SECRET_KEY: "sk_live_walks" } },
    'Set PAKSHI_STRIPE_SECRET_KEY to a secret or restricted test key, which starts with "sk_test_" or "rk_test_".',
  ],
  [
    "an older account without its key",
    { ...withStripe, secrets: { ...stripeKeys, PAKSHI_STRIPE_OLD_MERCHANT: "acct_old" } },
    'Set PAKSHI_STRIPE_OLD_SECRET_KEY to a secret or restricted test key, which starts with "sk_test_" or "rk_test_".',
  ],
  [
    "one account under both names",
    { ...withStripe, secrets: withOlder(stripeKeys, "acct_walks") },
    "PAKSHI_STRIPE_MERCHANT and PAKSHI_STRIPE_OLD_MERCHANT name the same account. Clear the PAKSHI_STRIPE_OLD_ settings, or set them to the account before it.",
  ],
  [
    "a live Razorpay key",
    { ...withRazorpay, secrets: { ...razorpayKeys, PAKSHI_RAZORPAY_KEY_ID: "rzp_live_walks" } },
    'Set PAKSHI_RAZORPAY_KEY_ID to a test key ID, which starts with "rzp_test_".',
  ],
  [
    "a mIPS address outside mips.mu",
    {
      ...withMips,
      secrets: { ...mipsKeys, PAKSHI_MIPS_API_ORIGIN: "https://mips.mu.example.org" },
    },
    "Set PAKSHI_MIPS_API_ORIGIN to the sandbox's HTTPS API origin at mips.mu.",
  ],
];

for (const [mistake, settings, message] of refused)
  it.effect(`a release stops with the fix for ${mistake}`, () =>
    Effect.gen(function* () {
      expect(yield* Effect.flip(storefront(settings))).toMatchObject({
        _tag: "InvalidRelease",
        message,
      });
    }),
  );

it.effect("an account stays connected until its payments and refunds are settled", () =>
  Effect.gen(function* () {
    const old = new RefundingMerchant("acct_old", "stripe");
    const { checkout, deploy } = yield* storefront({ merchant: old });
    const next = new RefundingMerchant("acct_new", "stripe");
    const move = (merchants: RefundingMerchant[]) => deploy({ merchants, offers: {} });
    const refused = Effect.fnUntraced(function* (merchant: RefundingMerchant, fix: string) {
      expect(yield* Effect.flip(move([merchant]))).toMatchObject({
        _tag: "InvalidRelease",
        message: `1 payment through the "stripe" account "acct_old" is not settled yet. ${fix} If the provider has not answered for a day, settle it by hand in Studio, under Payments.`,
      });
    });
    const keys =
      "Set the ID and the keys of that account as PAKSHI_STRIPE_OLD_MERCHANT and so on until it is.";
    const provider =
      'Keep "stripe" in checkout\'s providers, after the provider that takes new payments. To roll back, publish a new build of the old code with both providers.';
    yield* move([next]);
    const { checkoutId } = yield* ready(checkout.start(recording));
    yield* refused(next, keys);
    yield* refused(new RefundingMerchant("other"), provider);
    old.pay(checkoutId);
    yield* checkout.webhook(old.notice(checkoutId));
    yield* checkout.work();
    yield* move([next]);

    old.nextStatus = "pending";
    yield* checkout.refund({ checkoutId, idempotencyKey: "half", amount: 400 });
    yield* refused(next, keys);
    old.reported = { status: "succeeded" };
    yield* checkout.reconcile(checkoutId);
    yield* checkout.work();
    const moved = yield* move([next]);
    expect(yield* moved.refund({ checkoutId, idempotencyKey: "rest", amount: 400 })).toEqual({
      status: "unsupported",
    });
    const back = yield* move([old]);
    old.reported = {};
    old.nextStatus = "succeeded";
    expect(yield* back.refund({ checkoutId, idempotencyKey: "rest", amount: 400 })).toEqual({
      status: "succeeded",
      refunded: 800,
    });
  }),
);

it.effect("an account stays connected while a buyer can still pay an expired checkout", () =>
  Effect.gen(function* () {
    // The database's own clock also has to find it unfinished.
    yield* TestClock.setTime(Date.UTC(2100, 0, 1));
    const old = new RefundingMerchant("acct_old", "stripe");
    const next = new RefundingMerchant("acct_new", "stripe");
    const { checkout, deploy } = yield* storefront({ merchant: old });
    const { checkoutId } = yield* ready(checkout.start(recording));
    const { id, amount, currency } = old.session(checkoutId).current;
    const lateUntil = Date.UTC(2100, 0, 5);
    const terms = { id, checkoutId, amount, currency };
    old.session(checkoutId).current = { ...terms, status: "expired", lateUntil };
    yield* TestClock.adjust("36 minutes");
    yield* checkout.drain();
    expect(yield* checkout.get(checkoutId)).toMatchObject({ status: "expired" });
    expect((yield* Effect.flip(deploy({ merchants: [next] }))).message).toMatch(
      /until it is\. A buyer can still pay an expired checkout until 2100-01-05T00:00:00\.000Z\.$/u,
    );
    expect((yield* Effect.flip(deploy({ features: [], offers: {} }))).message).toContain(
      `Keep access until these purchases are finished: ${checkoutId}.`,
    );
    yield* deploy({ merchants: [next, old] });
    yield* TestClock.adjust("4 days");
    yield* deploy({ merchants: [next] });
  }),
);

it.effect("a release keeps the modules that an unfinished purchase needs", () =>
  Effect.gen(function* () {
    const { checkout, merchant, deploy } = yield* storefront();
    const withoutAccess = deploy({ features: [], offers: {} });
    const { checkoutId } = yield* ready(checkout.start(recording));
    const refused = Effect.gen(function* () {
      expect(yield* Effect.flip(withoutAccess)).toMatchObject({
        _tag: "InvalidRelease",
        message: expect.stringContaining(
          `Keep access until these purchases are finished: ${checkoutId}.`,
        ),
      });
    });
    yield* refused;
    merchant.pay(checkoutId);
    yield* checkout.webhook(merchant.notice(checkoutId));
    yield* refused;
    yield* checkout.work();
    yield* withoutAccess;

    merchant.nextStatus = "pending";
    yield* checkout.refund({ checkoutId, idempotencyKey: "all", amount: 800 });
    yield* refused;
    merchant.reported = { status: "succeeded" };
    yield* checkout.reconcile(checkoutId);
    yield* checkout.work();
    yield* withoutAccess;
  }),
);

it.effect("a shop moves to a new account while the old one settles what it started", () =>
  Effect.gen(function* () {
    const old = new RefundingMerchant("acct_old", "stripe");
    const next = new RefundingMerchant("acct_new", "stripe");
    const { checkout, deploy } = yield* storefront({ merchant: old });
    const { checkoutId: early } = yield* ready(checkout.start(recording));
    const moved = yield* deploy({ merchants: [next, old] });
    const { checkoutId: late } = yield* ready(
      moved.start({ ...recording, offer: "beach", idempotencyKey: "after" }),
    );
    expect([old.sessions.size, next.sessions.size]).toEqual([1, 1]);

    // Both accounts send their messages to the address of the provider.
    old.pay(early);
    next.pay(late);
    expect(yield* moved.webhook(old.notice(early))).toBe(true);
    expect(yield* moved.webhook(next.notice(late))).toBe(true);
    const forged = { ...old.notice(early), headers: new Headers({ "X-Signature": "acct_other" }) };
    expect(yield* moved.webhook(forged)).toBe(false);
    yield* moved.work();
    expect(yield* moved.get(early)).toMatchObject({
      status: "paid",
      account: { provider: "stripe", merchant: "acct_old" },
    });
    expect(yield* moved.get(late)).toMatchObject({
      status: "paid",
      account: { provider: "stripe", merchant: "acct_new" },
    });
    expect(
      yield* moved.refund({ checkoutId: early, idempotencyKey: "sorry", amount: 800 }),
    ).toEqual({ status: "succeeded", refunded: 800 });
    expect([old.issued.size, next.issued.size]).toEqual([1, 0]);
  }),
);

it.effect("only the account whose settings are given is tried before a release goes live", () =>
  Effect.gen(function* () {
    const old = new RefundingMerchant("acct_old", "stripe");
    const next = new RefundingMerchant("acct_new", "stripe");
    const { deploy } = yield* storefront({ merchant: next });
    const release = (...given: string[]) => deploy({ merchants: [next, old], given });
    next.unavailable = true;
    yield* release();
    yield* release("PAKSHI_FORMS_CRM_SECRET", "PAKSHI_STRIPE_OLD_KEY");
    expect(yield* Effect.flip(release("PAKSHI_STRIPE_KEY"))).toMatchObject({
      _tag: "InvalidRelease",
      message:
        'The provider "stripe" did not confirm the account "acct_new". Check the PAKSHI_STRIPE_ settings. If the provider is down, try again later. The site keeps the settings it had.',
    });
    next.unavailable = false;
    old.unavailable = true;
    yield* release("PAKSHI_STRIPE_MERCHANT");
    expect((yield* Effect.flip(release("PAKSHI_STRIPE_OLD_MERCHANT"))).message).toContain(
      "Check the PAKSHI_STRIPE_OLD_ settings",
    );
  }),
);

it.effect("a rollback tries the account of a provider that the live release does not use", () =>
  Effect.gen(function* () {
    const stripe = new RefundingMerchant("acct_walks", "stripe");
    const razorpay = new RefundingMerchant("acc_walks", "razorpay");
    const { deploy } = yield* storefront({ merchant: stripe });
    yield* deploy({ merchants: [razorpay], given: [] });
    stripe.unavailable = true;
    yield* deploy({ merchants: [razorpay], given: [] });
    expect((yield* Effect.flip(deploy({ merchants: [stripe], given: [] }))).message).toContain(
      'The provider "stripe" did not confirm the account "acct_walks".',
    );
  }),
);

it.effect("a move to a new account refuses an old key that can't read the old payments", () =>
  Effect.gen(function* () {
    const old = new RefundingMerchant("acct_old", "stripe");
    const next = new RefundingMerchant("acct_new", "stripe");
    const { checkout, deploy } = yield* storefront({ merchant: old });
    yield* ready(checkout.start(recording));
    const given = ["OLD_MERCHANT", "OLD_KEY", "OLD_WEBHOOK_SECRET"].map(
      (name) => "PAKSHI_STRIPE_" + name,
    );
    const mistaken = new RefundingMerchant("acct_old", "stripe");
    expect((yield* Effect.flip(deploy({ merchants: [next, mistaken], given }))).message).toContain(
      'did not confirm the account "acct_old". Check the PAKSHI_STRIPE_OLD_ settings.',
    );
    yield* deploy({ merchants: [next, old], given });
  }),
);

it.effect("a wrong account ID can be corrected after a sale by giving all the keys with it", () =>
  Effect.gen(function* () {
    const typo = new RefundingMerchant("acct_wlaks", "stripe");
    const { checkout, deploy } = yield* storefront({ merchant: typo });
    const { checkoutId } = yield* ready(checkout.start(recording));
    typo.pay(checkoutId);
    yield* checkout.webhook(typo.notice(checkoutId));
    yield* checkout.work();
    // Both names have the same keys.
    const right = new RefundingMerchant("acct_walks", "stripe");
    for (const [id, session] of typo.sessions) right.sessions.set(id, session);
    const merchants = [right];
    const id = "PAKSHI_STRIPE_MERCHANT";
    const keys = ["PAKSHI_STRIPE_KEY", "PAKSHI_STRIPE_WEBHOOK_SECRET"];
    expect(
      (yield* Effect.flip(deploy({ merchants, given: [id, "PAKSHI_STRIPE_WEBHOOK_SECRET"] })))
        .message,
    ).toContain('did not confirm the account "acct_walks"');
    yield* deploy({ merchants, given: [id, ...keys] });
    // The newest checkout still has the wrong ID.
    yield* deploy({ merchants, given: keys });
  }),
);

it.effect.each([
  ["stripe", { ...withStripe, secrets: stripeKeys }],
  ["razorpay", { ...withRazorpay, secrets: razorpayKeys }],
  ["mips", { ...withMips, secrets: mipsKeys }],
] satisfies [string, Settings][])(
  "%s takes its keys from the operator, and refuses a forged notice",
  ([name, settings]) =>
    Effect.gen(function* () {
      const { checkout } = yield* storefront(settings);
      const address = `https://staff.walks.example/webhooks/payments/${name}`;
      const forged = new Request(address, { method: "POST", body: "{}" });
      expect((yield* checkout.visit(forged)).ok).toBe(false);
    }),
);

it.effect("a preview needs no keys, whichever provider the site has chosen", () =>
  Effect.gen(function* () {
    const { checkout } = yield* storefront({ ...withStripe, simulated: true });
    expect((yield* checkout.staff("list", {})).items).toEqual([]);
  }),
);
