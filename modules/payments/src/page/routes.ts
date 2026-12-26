import { pageRoutes, type PageRoute, type Visit } from "@repo/pages";
import * as Effect from "effect/Effect";

import { answerSubscription, cardGiven, showSubscription } from "./manage.ts";
import { answerPayment, comeBack, goToProvider, showPayment, tellState } from "./pay.ts";

const pay = "/pakshi/pay/:secret";
const manage = "/pakshi/subscriptions/:secret";

/** A failure here is one of ours or of the database, and the page says so. */
const route = <Answer, Failure, Services>(
  method: "GET" | "POST",
  path: `/pakshi/${string}`,
  answer: (visit: Visit, form: FormData) => Effect.Effect<Answer, Failure, Services>,
) => ({
  method,
  path,
  answer: (visit: Visit, form: FormData) => Effect.orDie(answer(visit, form)),
});

/** Pakshi's own pages for paying and for a subscription. */
export const paymentRoutes = pageRoutes([
  route("GET", pay, showPayment),
  route("POST", pay, answerPayment),
  route("GET", `${pay}/go`, goToProvider),
  route("GET", `${pay}/back`, comeBack),
  route("GET", `${pay}/state`, tellState),
  route("GET", manage, showSubscription),
  route("POST", manage, answerSubscription),
  route("GET", `${manage}/back`, cardGiven),
] satisfies readonly PageRoute<PageServices>[]);
type PageServices =
  | Effect.Services<ReturnType<typeof answerPayment>>
  | Effect.Services<ReturnType<typeof answerSubscription>>;
