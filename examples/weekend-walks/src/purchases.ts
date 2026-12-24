import type { CheckoutStatus, Confirmation } from "@pakshi/payments";
import { createServerFn } from "@tanstack/react-start";
import type { Client } from "pakshi";
import { z } from "zod";

import type config from "../pakshi.config";

const recovery = z.union([
  z.object({ idempotencyKey: z.uuidv4() }),
  z.object({ quoteId: z.string().min(1) }),
]);

const lookup = z.object({ checkoutId: z.string().min(1).optional(), recovery });

type Site = Client<typeof config>;

function progress(checkout: CheckoutStatus) {
  if (checkout.status !== "ready") return checkout;
  const { checkoutId, status, action } = checkout;
  if (action.kind !== "hosted") throw new Error("This site only opens hosted payment pages.");
  return { checkoutId, status, url: action.url };
}

function outcome(result: Confirmation) {
  return "checkoutId" in result ? progress(result) : result;
}

const purchase = { idempotencyKey: z.uuidv4() };

export const startPurchase = createServerFn({ method: "POST" })
  .validator(
    z.discriminatedUnion("offer", [
      z.object({ ...purchase, offer: z.literal("harbour-audio") }),
      z.object({
        ...purchase,
        offer: z.literal("library-monthly"),
        agreementId: z.string().min(1).optional(),
      }),
      z.object({ ...purchase, offer: z.literal("printed-map") }),
    ]),
  )
  .handler(async ({ context: { site, guestSite }, data }) => {
    // Signing in changes the buyer, and a retry only finds the purchase it repeats for the same one.
    if (data.offer === "printed-map") return outcome(await guestSite.checkout.start(data));
    const user = await site.auth.currentUser();
    if (!user) return { status: "forbidden" } as const;
    const { offer, idempotencyKey } = data;
    if (offer === "harbour-audio")
      return outcome(await site.checkout.start({ offer, idempotencyKey, recipient: user }));
    const { agreementId } = data;
    return outcome(
      await site.checkout.start({
        offer,
        idempotencyKey,
        subscriber: user,
        ...(agreementId && { agreementId }),
      }),
    );
  });

export const confirmBasket = createServerFn({ method: "POST" })
  .validator(z.object({ quoteId: z.string().min(1) }))
  .handler(async ({ context: { site, guestSite }, data }) => {
    const result = await site.checkout.confirm(data);
    // The buyer may have signed in after a guest payment for this basket opened.
    const unknown = result.status === "blocked" && result.reason === "missing";
    return outcome(unknown ? await guestSite.checkout.confirm(data) : result);
  });

/** Frees the basket for changes. Returns the purchase as it stands, in case the buyer already paid. */
export const cancelPayment = createServerFn({ method: "POST" })
  .validator(z.object({ quoteId: z.string().min(1) }))
  .handler(
    async ({ context: { site, guestSite }, data }) =>
      (await site.checkout.cancel(data)) ?? (await guestSite.checkout.cancel(data)),
  );

async function findPurchase(site: Site, { checkoutId, recovery }: z.infer<typeof lookup>) {
  const found = await (checkoutId
    ? site.checkout.status(checkoutId)
    : site.checkout.recover(recovery));
  if (!found) return null;
  const state = progress(found);
  if (state.status !== "paid") return state;
  return { ...state, order: await site.orders.byCheckout({ checkoutId: state.checkoutId }) };
}

/** Returns null when this visitor has no such purchase. */
export const getPurchase = createServerFn({ method: "POST" })
  .validator(lookup)
  .handler(
    async ({ context: { site, guestSite }, data }) =>
      (await findPurchase(site, data)) ?? findPurchase(guestSite, data),
  );

export type PurchaseProgress = NonNullable<Awaited<ReturnType<typeof getPurchase>>>;

/** The key travels in the request body, because addresses end up in logs. */
export const getOrder = createServerFn({ method: "POST" })
  .validator(z.object({ orderId: z.string(), token: z.string() }))
  .handler(({ context: { site }, data }) => site.orders.get(data));

export const getOrders = createServerFn({ method: "POST" })
  .validator(z.object({ checkoutIds: z.array(z.string().min(1)).max(20) }))
  .handler(async ({ context: { site, guestSite }, data }) => {
    const found = await Promise.all(
      data.checkoutIds.map(
        async (checkoutId) =>
          (await site.orders.byCheckout({ checkoutId })) ??
          guestSite.orders.byCheckout({ checkoutId }),
      ),
    );
    return found.filter((order) => order !== null);
  });
