import { commerce } from "@pakshi/commerce";
import { orders } from "@pakshi/orders";
import { checkout } from "@pakshi/payments";
import { defineSite } from "pakshi";
import { createClient, type RuntimeBinding } from "pakshi/server";

const config = defineSite({
  modules: {
    store: commerce(),
    purchases: orders({ path: "/receipt" }),
    checkout: checkout({ offers: {} }),
  },
});

export async function review(binding: RuntimeBinding, guest: string) {
  const site = createClient(config, { PAKSHI: binding }, { guest });
  const saved = await site.store.saveCart({
    market: "UK",
    currency: "GBP",
    cartId: "basket",
    revision: null,
    idempotencyKey: "add-map",
    lines: [{ variantId: "chart", quantity: 1 }],
  });
  if (saved.status !== "saved") return saved.status;
  const prepared = await site.store.prepare({ cartId: "basket" });
  if (prepared.status === "incomplete") return prepared.requirements;
  if (prepared.status === "ready") return site.checkout.confirm(prepared.quote);
  // @ts-expect-error The site cannot confirm a quote until it is ready.
  return prepared.quote;
}

export async function mistaken(binding: RuntimeBinding, quoteId: string) {
  const site = createClient(config, { PAKSHI: binding });
  // @ts-expect-error A site cannot name the source itself, so it cannot name the wrong one.
  await site.checkout.confirm({ id: quoteId, source: "commerce" });
}

export async function confirm(binding: RuntimeBinding, quoteId: string, guest: string) {
  const site = createClient(config, { PAKSHI: binding }, { guest });
  const sale = await site.checkout.confirm(site.store.quote(quoteId));
  if (sale.status !== "paid") return sale.status;
  const order = await site.purchases.byCheckout({ checkoutId: sale.checkoutId });
  if (order?.terms.delivery.kind === "shipping") return order.terms.delivery.address.city;
  // @ts-expect-error Only staff can issue refunds.
  return site.purchases.refund(order);
}
