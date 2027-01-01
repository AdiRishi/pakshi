import { accounts } from "@repo/accounts/contract";
import { countries } from "@repo/addresses/world";
import type { Collections } from "@repo/data";
import { goods, published } from "@repo/data/contract";
import { productsCollection } from "@repo/definition";
import type { Email } from "@repo/email";
import type { Files } from "@repo/files";
import { invoices } from "@repo/invoices/contract";
import { calls, type CallsOf } from "@repo/module/contract";
import { jobId, payloadVersion } from "@repo/module/host";
import {
  Database,
  doing,
  type ExplainJob,
  type Settings,
  type Studio,
  nightly,
  answerTo,
  inModule,
  Refusal,
  type Module,
} from "@repo/module/runtime";
import type { PaymentsServices } from "@repo/payments";
import { orderMoney } from "@repo/payments/contract";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";

import { addToCart, applyCode, chooseMarket, getCart, setQuantity } from "./cart/change.ts";
import { claimOrders, moveCart, readdressOrders, whatTheyOrdered } from "./cart/for-accounts.ts";
import { listCategories } from "./catalogue/categories.ts";
import { getProduct, listProducts } from "./catalogue/find.ts";
import { fittingProducts } from "./catalogue/fitting.ts";
import { presentProducts } from "./catalogue/product.ts";
import { followCatalogue, renewTerms, termsJob, writeTerms } from "./catalogue/terms.ts";
import { openCheckout, placeFromSite } from "./checkout/own-page.ts";
import { checkoutRoutes } from "./checkout/routes.ts";
import { startCheckout } from "./checkout/start.ts";
import { ShopCalls } from "./contract/index.ts";
import { ShopStaffCalls } from "./contract/staff.ts";
import { lookAtBooking, lookAtBookingJob } from "./couriers/book.ts";
import { courierRoute, followParcel, followParcelJob } from "./couriers/follow.ts";
import type { Couriers } from "./couriers/service.ts";
import { copyOrders } from "./customers/copy.ts";
import { buyers, eraseOrders } from "./customers/orders-of.ts";
import { buyerRequest, getOrder } from "./order-page/open.ts";
import { orderRoutes } from "./order-page/page.ts";
import { closeUnpaidJob, closeUnpaidOrder } from "./orders/close-unpaid.ts";
import {
  draftLink,
  orderLink,
  orderExpected,
  orderPlaced,
  orderReady,
  orderRevised,
  orderProposal,
  orderReturn,
  orderSent,
  orderUnpaid,
} from "./orders/emails.ts";
import {
  describeOnReceipt,
  endsUnpaid,
  followMoney,
  instalments,
  reservation,
} from "./orders/paying.ts";
import { listMine } from "./orders/present.ts";
import { linkedOrders } from "./orders/sales.ts";
import { tellBuyer, tellBuyerJob } from "./orders/tell-buyer.ts";
import { catalogue } from "./parts/catalogue.ts";
import { couriers } from "./parts/couriers.ts";
import { deliveries } from "./parts/deliveries.ts";
import { orders } from "./parts/orders.ts";
import { prices } from "./parts/prices.ts";
import { merchantPricing } from "./parts/pricing.ts";
import { products } from "./parts/products.ts";
import { sales } from "./parts/sales.ts";
import type { Services } from "./parts/services.ts";
import { stock } from "./parts/stock.ts";
import { taxes } from "./parts/taxes.ts";
import { ways } from "./parts/ways.ts";
import { withoutPrices } from "./prices/remarks.ts";
import { importPrices } from "./prices/set.ts";
import { findAttention, findWaiting } from "./staff/attention.ts";
import { pricesOfCopy } from "./staff/copy.ts";
import { respondToEdit } from "./staff/edits.ts";
import { findOrders } from "./staff/finds.ts";
import { lowStockEmail, lowStockJob, tellLowStock } from "./stock/email.ts";
import { migrations } from "./tables.ts";
import { queueTax, recordTax, recordTaxJob } from "./tax/recording.ts";
import { forStaff } from "./texts/staff/index.ts";
import { tidy, tidyJob } from "./tidy.ts";

/** What buyers see before they pay and afterwards, and where couriers send their messages. */
export const shopPages = Layer.mergeAll(checkoutRoutes, orderRoutes, courierRoute);

const ShopJobs = calls(
  termsJob,
  recordTaxJob,
  tellBuyerJob,
  closeUnpaidJob,
  lookAtBookingJob,
  followParcelJob,
  tidyJob,
);

const explainParcel: ExplainJob = () => ({
  needs: "orders.fulfil",
  title: forStaff.said("job.lookAtBooking"),
});
const explanations: Record<CallsOf<typeof ShopJobs>["_tag"], ExplainJob> = {
  "shop.record_tax": () => ({ needs: "settings.edit", title: forStaff.said("job.recordTax") }),
  "shop.write_terms": () => ({ needs: "products.publish", title: forStaff.said("job.follow") }),
  "shop.tell_buyer": () => ({ needs: "orders.read", title: forStaff.said("job.tellBuyer") }),
  "shop.close_unpaid": () => ({ needs: "orders.read", title: forStaff.said("job.closeUnpaid") }),
  "shop.look_at_booking": explainParcel,
  "shop.follow_parcel": explainParcel,
  "shop.tidy": () => ({ needs: "settings.edit", title: forStaff.said("job.tidy") }),
};

const work = [
  {
    ...doing(lowStockJob, () => tellLowStock),
    explain: () => ({ needs: "stock.edit", title: forStaff.said("stock.job") }) as const,
  },
];

/** A shop with its cart, stock, delivery and orders. Its products are content of the data module. */
export const shopModule: Module<
  PaymentsServices | Collections | Couriers | Files | Email | Studio | Settings
> = {
  id: "shop",
  installWhen: (site) => !!site.shop,
  migrations,
  backup: {
    afterwards: [
      // Restore removes due and attempted jobs. Keep any later retry already scheduled.
      `INSERT INTO pakshi_jobs (id, name, payload, payload_version, due_at, revision)
        SELECT '${jobId(recordTaxJob, "")}' || operation, '${recordTaxJob._tag}', json_object('operation', operation),
          '${payloadVersion(recordTaxJob.payloadSchema)}', coalesce(retry_at, 0), 'afterwards'
        FROM shop_tax_recordings WHERE reference IS NULL ON CONFLICT (id) DO NOTHING`,
    ],
  },
  calls: ShopCalls,
  staff: ShopStaffCalls,
  ...orders,
  operations: [
    ...orders.operations,
    ...sales,
    ...(catalogue.operations ?? []),
    ...(merchantPricing.operations ?? []),
    ...(deliveries.operations ?? []),
    ...ways.operations,
    ...(couriers.operations ?? []),
    ...(stock.operations ?? []),
    ...(taxes.operations ?? []),
  ],
  things: {
    ...orders.things,
    ...products.things,
    ...prices.things,
    ...stock.things,
    ...merchantPricing.things,
    ...deliveries.things,
    ...ways.things,
    ...couriers.things,
    ...taxes.things,
  },
  jobs: ShopJobs,
  work,
  explainJob: (name, payload) => {
    const job = ShopJobs.requests.get(name);
    const explain = job ? explanations[job._tag] : work.find((task) => task.name === name)?.explain;
    if (!explain) throw new Error(`Unknown shop job ${name}`);
    return explain(name, payload);
  },
  answers: [
    answerTo(accounts, "visiting", moveCart),
    answerTo(accounts, "moved", moveCart),
    answerTo(accounts, "readdressed", readdressOrders),
    answerTo(accounts, "claimed", claimOrders),
    answerTo(accounts, "erased", eraseOrders),
    answerTo(accounts, "copied", copyOrders),
    answerTo(accounts, "sets", () => buyers),
    answerTo(accounts, "opens", whatTheyOrdered),
    answerTo(published, "changed", followCatalogue),
    answerTo(published, "fitting", fittingProducts),
    answerTo(goods, "describes", ({ collection, rows, language }) =>
      collection === productsCollection ? presentProducts(rows, language) : Effect.succeed(null),
    ),
    answerTo(goods, "priced", ({ prices: written }) => importPrices(written)),
    answerTo(goods, "copied", pricesOfCopy),
    answerTo(
      invoices,
      "issued",
      Effect.fnUntraced(function* ({ source, sourceId, id, once, document }) {
        if (source === "shop") {
          yield* queueTax(sourceId, id, document);
          if (document.kind === "credit_note") {
            const { sql } = yield* Database;
            yield* sql`UPDATE shop_refund_credits SET document=${id}, number=${document.number} WHERE once=${once}`;
          }
        }
        return { authority: null };
      }),
    ),
    answerTo(orderMoney, "linked", linkedOrders),
    answerTo(orderMoney, "changed", followMoney),
    answerTo(orderMoney, "ends", endsUnpaid),
    answerTo(orderMoney, "instalments", instalments),
    answerTo(orderMoney, "reservation", reservation),
    answerTo(orderMoney, "receipt", describeOnReceipt),
  ],
  pages: shopPages,
  finds: findOrders,
  waits: findWaiting,
  attention: findAttention,
  emails: [
    orderExpected,
    orderPlaced,
    orderSent,
    orderReady,
    orderRevised,
    orderProposal,
    orderReturn,
    orderUnpaid,
    draftLink,
    orderLink,
    lowStockEmail,
  ],
  prepare: ({ shop }) => {
    const policy = shop?.returns;
    if (
      policy &&
      (new Set(policy.reasons).size !== policy.reasons.length ||
        new Set(policy.shipping.map((method) => method.name)).size !== policy.shipping.length)
    )
      return new Refusal({
        code: "invalid",
        message: "Use a different name for each return reason and each shipping option.",
      });
    const unknown = shop?.deliverTo.filter((country) => !countries.includes(country)) ?? [];
    return unknown.length
      ? new Refusal({
          code: "invalid",
          message: `shop.deliverTo has ${unknown.join(", ")}, and there is no such country. Britain is "GB".`,
        })
      : Effect.void;
  },
  remarks: withoutPrices,
  whenLive: (site) =>
    renewTerms(site).pipe(Effect.catchTags({ SqlError: Effect.die, RuleBroken: Effect.die })),
  // Also without a shop, because an earlier release may have left carts behind.
  schedules: (site) => [
    nightly(tidyJob, site),
    ...(site.shop && site.email ? [nightly(lowStockJob, site)] : []),
  ],
};

const CallsLayer = ShopCalls.toLayer(
  Effect.map(inModule<Services>(), (handle) => ({
    "shop.products.get": handle(getProduct),
    "shop.products.list": handle(listProducts),
    "shop.categories": handle(listCategories),
    "shop.cart.market": handle(chooseMarket),
    "shop.cart.get": handle(getCart),
    "shop.cart.add": handle(addToCart),
    "shop.cart.set": handle(setQuantity),
    "shop.cart.applyCode": handle(applyCode),
    "shop.checkout": handle(startCheckout),
    "shop.open_checkout": handle(openCheckout),
    "shop.place_order": handle(placeFromSite),
    "shop.orders.respond": handle(respondToEdit),
    "shop.orders.requestReturn": handle(buyerRequest),
    "shop.orders.get": handle(getOrder),
    "shop.orders.mine": handle(listMine),
  })),
);

const JobsLayer = ShopJobs.toLayer(
  Effect.map(inModule<Services>(), (handle) => ({
    "shop.record_tax": handle(recordTax),
    "shop.write_terms": handle(writeTerms),
    "shop.tell_buyer": handle(tellBuyer),
    "shop.close_unpaid": handle(closeUnpaidOrder),
    "shop.look_at_booking": handle(lookAtBooking),
    "shop.follow_parcel": handle(followParcel),
    "shop.tidy": handle(tidy),
  })),
);

export const shopLayer = Layer.mergeAll(CallsLayer, JobsLayer, products.layer, prices.layer);
