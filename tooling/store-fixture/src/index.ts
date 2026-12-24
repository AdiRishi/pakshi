import { makeAccess } from "@pakshi/access-runtime";
import { makeCommerce } from "@pakshi/commerce-runtime";
import { makeCustomers } from "@pakshi/customers-runtime";
import { makeOrders } from "@pakshi/orders-runtime";
import { makeCheckout, type Checkout, type CheckoutOptions } from "@pakshi/payments-runtime";
import { makeSubscriptions } from "@pakshi/subscriptions-runtime";
import { Effect } from "effect";

interface Settings extends Omit<
  CheckoutOptions,
  "db" | "sources" | "access" | "subscriptions" | "orders"
> {
  readonly db: Parameters<typeof makeCustomers>[0];
}

export interface Shop extends Checkout {
  readonly customers: ReturnType<typeof makeCustomers>;
  readonly access: ReturnType<typeof makeAccess>;
  readonly subscriptions: ReturnType<typeof makeSubscriptions>;
  readonly commerce: ReturnType<typeof makeCommerce>;
  readonly orders: ReturnType<typeof makeOrders>;
}

/** Payments with every module that can price or deliver a sale, on a database it initializes. */
export async function openShop(settings: Settings): Promise<Shop> {
  const { db } = settings;
  const customers = makeCustomers(db);
  const access = makeAccess({ db, customers });
  const subscriptions = makeSubscriptions({ db, customers, access: access.memberships });
  const commerce = makeCommerce({ db });
  const orders = makeOrders({
    db,
    restoreStock: Effect.fnUntraced(function* ({ reference, idempotencyKey, lines, reason }) {
      const { status } = yield* commerce.restock({
        quoteId: reference,
        idempotencyKey,
        lines,
        reason,
      });
      if (status !== "saved") return yield* Effect.fail(status);
    }),
  });
  const modules = { customers, access, subscriptions, commerce, orders };
  const checkout = makeCheckout({
    ...settings,
    access,
    subscriptions,
    orders,
    sources: { commerce },
  });
  for (const module of [...Object.values(modules), checkout])
    await Effect.runPromise(module.initialize());
  return { ...checkout, ...modules };
}
