import { addressLines, describeThing } from "@repo/definition/values";
import { Email } from "@repo/email";
import { call } from "@repo/module/contract";
import { Call } from "@repo/module/runtime";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

import { inLanguage, listDeliveries } from "../checkout/deliveries.ts";
import { checkoutWords } from "../checkout/words.ts";
import { writingIn } from "../site.ts";
import { linesOf, orderById, stillTheirs, type OrderRow } from "./rows.ts";

const About = Schema.Literals(["sent", "ready"]);
export type About = typeof About.Type;

/**
 * Tells the buyer that their order was sent, or that they can come for it. `mail` names one email,
 * which goes out once.
 */
export const tellBuyerJob = call("shop.tell_buyer", {
  input: { order: Schema.String, about: About, mail: Schema.String },
  output: Schema.Void,
});

/** Where the buyer comes for it, and when, as staff say it now. */
const describePlace = Effect.fnUntraced(function* (order: OrderRow) {
  const ways = yield* listDeliveries(order.currency);
  const [first] = (yield* Call).release.definition.languages;
  const help = ways.find(({ id }) => id === order.delivery_id)?.help ?? {};
  return [order.delivery_name, inLanguage(help, order.language, first)].filter(Boolean).join("\n");
});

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
  if (!order || order.email === null) return;
  const { tag, texts } = yield* writingIn(order.language);
  const say = checkoutWords[texts];
  const number = String(order.number);
  const name = order.name ?? "";
  const things = stillTheirs((yield* linesOf([id])).get(id) ?? []);
  const paragraphs = [
    about === "sent" ? say.sentWhy(name, number) : say.readyWhy(name, number),
    things.map(describeThing).join("\n"),
    order.address &&
      [say.sentTo, name, ...addressLines(order.address, tag)].filter(Boolean).join("\n"),
    order.tracking_url && say.track(order.tracking_url),
    about === "ready" && (yield* describePlace(order)),
  ];
  const { send } = yield* Email;
  yield* send({
    to: order.email,
    subject: about === "sent" ? say.sent(number) : say.ready(number),
    text: paragraphs.filter(Boolean).join("\n\n"),
    once: `shop:about:${mail}`,
    secret: false,
  }).pipe(
    // The site has no email any more, or the address can't be one.
    Effect.catchTag("Refusal", (refusal) =>
      Effect.logWarning("An email about an order wasn't sent", refusal),
    ),
  );
});
