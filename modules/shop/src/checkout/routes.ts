import { pageRoutes, type PageRoute } from "@repo/pages";
import * as Effect from "effect/Effect";

import { answerCheckout, showCheckout } from "./page.ts";

const path = "/pakshi/checkout/:secret";

/** Pakshi's own page for the address and the delivery of an order. */
export const checkoutRoutes = pageRoutes([
  { method: "GET", path, answer: (visit) => Effect.orDie(showCheckout(visit)) },
  { method: "POST", path, answer: (visit, form) => Effect.orDie(answerCheckout(visit, form)) },
] satisfies readonly PageRoute<Effect.Services<ReturnType<typeof answerCheckout>>>[]);
