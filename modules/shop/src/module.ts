import type { Accounts, CurrentAccount } from "@repo/accounts";
import { accounts } from "@repo/accounts/contract";
import { countries } from "@repo/addresses/world";
import type { Collections, Published } from "@repo/data";
import { published } from "@repo/data/contract";
import type { Email } from "@repo/email";
import type { Files } from "@repo/files";
import { calls } from "@repo/module/contract";
import {
  answerTo,
  inModule,
  Refusal,
  type Database,
  type Events,
  type Jobs,
  type Module,
} from "@repo/module/runtime";
import type { PaymentsServices } from "@repo/payments";
import { payments } from "@repo/payments/contract";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";

import { addToCart, applyCode, getCart, setQuantity } from "./cart/change.ts";
import { forgetCart, moveCart, readdressOrders, whatTheyOrdered } from "./cart/for-accounts.ts";
import { listCategories } from "./catalogue/categories.ts";
import { getProduct, listProducts } from "./catalogue/find.ts";
import { followProducts, renewTerms, termsJob, writeTerms } from "./catalogue/terms.ts";
import { checkoutRoutes } from "./checkout/routes.ts";
import { startCheckout } from "./checkout/start.ts";
import { ShopCalls } from "./contract/index.ts";
import { ShopStaffCalls } from "./contract/staff.ts";
import { orderReady, orderSent } from "./orders/emails.ts";
import {
  expectMoney,
  keepOrder,
  orderIsCancelled,
  orderIsOwed,
  orderIsPaid,
  releaseOrder,
  whereOnReceipt,
} from "./orders/paying.ts";
import { getOrder, listMine } from "./orders/present.ts";
import { tellBuyer, tellBuyerJob } from "./orders/tell-buyer.ts";
import { findAttention, findWaiting } from "./staff/attention.ts";
import { copyProduct } from "./staff/copy.ts";
import { findOrders } from "./staff/finds.ts";
import { countOrders, listAwaited, listOrders, showOrder, showSlips } from "./staff/orders.ts";
import {
  deleteCode,
  deleteDelivery,
  listCodes,
  saveCode,
  saveDelivery,
  showDeliveries,
} from "./staff/prices.ts";
import { priceThings, takeBack, takeBackAndRefund } from "./staff/returns.ts";
import { exportOrders, showSales } from "./staff/sales.ts";
import {
  cancelOrder,
  changeBuyer,
  correctSent,
  markCollected,
  markReady,
  markSent,
  stepBack,
} from "./staff/send.ts";
import { changeStock, listLowStock, listStockChanges, showStock } from "./staff/stock.ts";
import {
  codeThing,
  copiedProductThing,
  deliveryThing,
  orderThing,
  stockThing,
} from "./staff/things.ts";
import { migrations } from "./tables.ts";
import { forStaff } from "./texts/staff/index.ts";
import { tidy, tidyJob } from "./tidy.ts";

const ShopJobs = calls(termsJob, tellBuyerJob, tidyJob);

/** A shop with its cart, stock, delivery and orders. Its products are content of the data module. */
export const shopModule: Module<PaymentsServices | Published | Collections | Files> = {
  id: "shop",
  migrations,
  calls: ShopCalls,
  staff: ShopStaffCalls,
  things: {
    order: orderThing,
    stock: stockThing,
    copied_product: copiedProductThing,
    delivery: deliveryThing,
    code: codeThing,
  },
  jobs: ShopJobs,
  answers: [
    answerTo(accounts, "moved", moveCart),
    answerTo(accounts, "readdressed", readdressOrders),
    answerTo(accounts, "erased", forgetCart),
    answerTo(accounts, "opens", whatTheyOrdered),
    answerTo(published, "changed", followProducts),
    answerTo(payments, "kept", keepOrder),
    answerTo(payments, "expected", expectMoney),
    answerTo(payments, "paid", orderIsPaid),
    answerTo(payments, "released", releaseOrder),
    answerTo(payments, "cancelled", orderIsCancelled),
    answerTo(payments, "owed", orderIsOwed),
    answerTo(payments, "receipt", whereOnReceipt),
  ],
  pages: checkoutRoutes,
  finds: findOrders,
  waits: findWaiting,
  attention: findAttention,
  emails: [orderSent, orderReady],
  prepare: ({ shop }) => {
    const unknown = shop?.deliverTo.filter((country) => !countries.includes(country)) ?? [];
    return unknown.length
      ? new Refusal({
          code: "invalid",
          message: `shop.deliverTo has ${unknown.join(", ")}, and there is no such country. Britain is "GB".`,
        })
      : Effect.void;
  },
  whenLive: (site) =>
    renewTerms(site).pipe(Effect.catchTags({ SqlError: Effect.die, RuleBroken: Effect.die })),
  explainJob: (name) =>
    name === tellBuyerJob._tag
      ? {
          needs: "orders.read",
          title: forStaff.said("job.tellBuyer"),
        }
      : {
          needs: "products.publish",
          title: forStaff.said("job.follow"),
        },
  // Also without a shop, because an earlier release may have left carts behind.
  schedules: ({ timeZone }) => [
    { name: tidyJob._tag, job: tidyJob._tag, payload: {}, cron: "40 3 * * *", timeZone },
  ],
};

type Services =
  | PaymentsServices
  | Published
  | Collections
  | Files
  | Accounts
  | CurrentAccount
  | Database
  | Email
  | Events
  | Jobs;

const CallsLayer = ShopCalls.toLayer(
  Effect.map(inModule<Services>(), (handle) => ({
    "shop.products.get": handle(getProduct),
    "shop.products.list": handle(listProducts),
    "shop.categories": handle(listCategories),
    "shop.cart.get": handle(getCart),
    "shop.cart.add": handle(addToCart),
    "shop.cart.set": handle(setQuantity),
    "shop.cart.applyCode": handle(applyCode),
    "shop.checkout": handle(startCheckout),
    "shop.orders.get": handle(getOrder),
    "shop.orders.mine": handle(listMine),
  })),
);

const StaffLayer = ShopStaffCalls.toLayer(
  Effect.map(inModule<Services>(), (handle) => ({
    "shop.stock": handle(showStock),
    "shop.change_stock": handle(changeStock),
    "shop.low_stock": handle(listLowStock),
    "shop.copy_product": handle(copyProduct),
    "shop.stock_changes": handle(listStockChanges),
    "shop.deliveries": handle(showDeliveries),
    "shop.save_delivery": handle(saveDelivery),
    "shop.delete_delivery": handle(deleteDelivery),
    "shop.codes": handle(listCodes),
    "shop.save_code": handle(saveCode),
    "shop.delete_code": handle(deleteCode),
    "shop.orders": handle(listOrders),
    "shop.count_orders": handle(countOrders),
    "shop.awaited_orders": handle(listAwaited),
    "shop.order": handle(showOrder),
    "shop.slips": handle(showSlips),
    "shop.mark_sent": handle(markSent),
    "shop.correct_sent": handle(correctSent),
    "shop.step_back": handle(stepBack),
    "shop.change_buyer": handle(changeBuyer),
    "shop.mark_ready": handle(markReady),
    "shop.mark_collected": handle(markCollected),
    "shop.price_things": handle(priceThings),
    "shop.take_back": handle(takeBack),
    "shop.take_back_and_refund": handle(takeBackAndRefund),
    "shop.cancel_order": handle(cancelOrder),
    "shop.sales": handle(showSales),
    "shop.export_orders": handle(exportOrders),
  })),
);

const JobsLayer = ShopJobs.toLayer(
  Effect.map(inModule<Services>(), (handle) => ({
    "shop.write_terms": handle(writeTerms),
    "shop.tell_buyer": handle(tellBuyer),
    "shop.tidy": handle(tidy),
  })),
);

export const shopLayer = Layer.mergeAll(CallsLayer, StaffLayer, JobsLayer);
