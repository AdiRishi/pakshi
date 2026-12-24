import * as Schema from "effect/Schema";

import type { account } from "./host.ts";

/** A shop that sells one map and hands it over at the counter. */
export function selling(amount: number) {
  const map = {
    title: "Folded map",
    amount,
    currency: "GBP",
    taxClass: "zero",
    fulfilment: { kind: "order", collection: "Ferry steps" },
  } as const;
  return {
    modules: [
      { id: "orders", runtime: "@pakshi/orders-runtime", options: { path: "/order" } },
      {
        id: "payments",
        runtime: "@pakshi/payments-runtime",
        options: {
          providers: [],
          presentation: "hosted",
          returnPath: "/",
          tax: { mode: "inclusive", rates: { zero: 0 } },
          offers: { map },
        },
      },
    ],
  } as const;
}

const readPurchase = Schema.decodeUnknownSync(
  Schema.Struct({ checkoutId: Schema.String, action: Schema.Struct({ url: Schema.String }) }),
);

type Call = Awaited<ReturnType<typeof account>>["call"];

export async function buyer(call: Call) {
  const guest = await call("guests/issue", {}, { credential: null });
  const headers = { "x-guest": Schema.decodeUnknownSync(Schema.String)(guest) };
  return {
    start: async (idempotencyKey: string) =>
      readPurchase(await call("payments/start", headers, { offer: "map", idempotencyKey })),
    status: (checkoutId: string) => call("payments/status", headers, checkoutId),
  };
}

export function pay(url: string) {
  return fetch(url, {
    method: "POST",
    redirect: "manual",
    headers: {
      Origin: new URL(url).origin,
      "Content-Type": "application/x-www-form-urlencoded",
    },
    body: "decision=pay",
  });
}
