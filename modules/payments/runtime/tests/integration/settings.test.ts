import { expect, it } from "@effect/vitest";
import mips from "@pakshi/mips-runtime";
import razorpay from "@pakshi/razorpay-runtime";
import stripe from "@pakshi/stripe-runtime";
import { RefundingMerchant } from "@repo/store-fixture";
import { Effect } from "effect";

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
    const keys = "Keep the PAKSHI_STRIPE_ settings of that account until it is.";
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
