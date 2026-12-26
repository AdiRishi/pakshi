import { Email } from "@repo/email";
import { call } from "@repo/module/contract";
import { Database, Jobs, readerFor, log } from "@repo/module/runtime";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

import { orderNews, orderReady, orderSent, orderUnpaid, readyNews, sentNews } from "./emails.ts";
import { orderById, type OrderRow } from "./rows.ts";

const About = Schema.Literals(["sent", "ready", "unpaid"]);
export type About = typeof About.Type;

/**
 * Tells the buyer that their order was sent, that they can come for it, or that it ended unpaid. `mail`
 * names one email, which goes out once.
 */
export const tellBuyerJob = call("shop.tell_buyer", {
  input: { order: Schema.String, about: About, mail: Schema.String },
  output: Schema.Void,
});

/** How long somebody can take a step back before the buyer hears of it. */
const mindChanges = 30_000;

/** Emails the buyer once a batch is saved, or a little later. */
export const emailBuyer = Effect.fnUntraced(function* (
  order: string,
  about: About,
  canTakeBack = false,
) {
  const at = canTakeBack && new Date((yield* Clock.currentTimeMillis) + mindChanges);
  const email = { order, about, mail: crypto.randomUUID() };
  const jobs = yield* Jobs;
  return yield* jobs.save(tellBuyerJob, email, { key: `${order} ${about}`, ...(at && { at }) });
});

/** Whether the email is still true. Staff can have taken the step back since. */
const isStill = ({ status, fulfilment_state: state }: OrderRow, about: About) => {
  if (about === "unpaid") return status === "cancelled";
  return status === "placed" && state === (about === "sent" ? "sent" : "packed");
};

export const tellBuyer = Effect.fn("shop.tellBuyer")(function* ({
  order: id,
  about,
  mail,
}: {
  order: string;
  about: About;
  mail: string;
}) {
  const order = yield* orderById(id);
  if (!order || order.email === null || !isStill(order, about)) return;
  const { tell } = yield* Email;
  const sending = {
    to: order.email,
    reader: yield* readerFor(order.language),
    once: `shop:about:${mail}`,
    secret: false,
  } as const;
  const send = {
    sent: Effect.flatMap(sentNews(order), (news) => tell(orderSent, news, sending)),
    ready: Effect.flatMap(readyNews(order), (news) => tell(orderReady, news, sending)),
    unpaid: Effect.flatMap(orderNews(order), (news) => tell(orderUnpaid, news, sending)),
  };
  const { sql } = yield* Database;
  yield* send[about].pipe(
    Effect.andThen(sql`UPDATE shop_orders SET told_at = ${yield* Clock.currentTimeMillis}
      WHERE id = ${id}`),
    // The site has no email any more, or the address can't be one.
    Effect.catchTag("Refusal", (refusal) =>
      log.warning("An email about an order wasn't sent", refusal),
    ),
  );
});
