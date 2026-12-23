import { checkout, collectAt, libraryPass, personalAccess } from "@pakshi/payments";
import { defineSite } from "pakshi";
import { createClient, type RuntimeBinding } from "pakshi/server";

const config = defineSite({
  modules: {
    shop: checkout({
      offers: {
        audio: {
          title: "Harbour Loop",
          amount: 800,
          currency: "GBP",
          fulfilment: personalAccess("harbour"),
        },
        pass: {
          title: "All walks",
          amount: 1500,
          currency: "GBP",
          fulfilment: libraryPass("monthly", 1, ["harbour", "canal"]),
        },
        map: {
          title: "Folded map",
          amount: 200,
          currency: "GBP",
          fulfilment: collectAt("The ferry"),
        },
      },
    }),
  },
});

export async function buy(
  binding: RuntimeBinding<typeof config>,
  visitor: { id: string },
  key: string,
) {
  const { shop } = createClient(config, binding, { cookie: "session" });
  const audio = await shop.start({ offer: "audio", recipient: visitor, idempotencyKey: key });
  if (audio.status === "ready" && audio.action.kind === "hosted") return audio.action.url;
  if (audio.status === "pending") return shop.status(audio.checkoutId);
  if (audio.status === "paid") return audio.fulfilment;
  return shop.recover({ idempotencyKey: key });
}

export async function offers(binding: RuntimeBinding<typeof config>, key: string) {
  const site = createClient(config, binding, { guest: await binding.guest() });
  await site.shop.start({ offer: "map", idempotencyKey: key });
  await site.shop.start({ offer: "pass", subscriber: { id: "walker" }, idempotencyKey: key });
  // @ts-expect-error A recording needs a recipient, even with a guest credential.
  await site.shop.start({ offer: "audio", idempotencyKey: key });
  // @ts-expect-error A subscriber must be selected separately for a library pass.
  await site.shop.start({ offer: "pass", recipient: { id: "walker" }, idempotencyKey: key });
  // @ts-expect-error The site has no offer with this name.
  await site.shop.start({ offer: "museum", idempotencyKey: key });
  // @ts-expect-error The payment amount comes from the saved offer.
  await site.shop.start({ offer: "map", amount: 1, idempotencyKey: key });
}
