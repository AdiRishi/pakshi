import { Email } from "@repo/email";
import { call } from "@repo/runtime/contract";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

import { checkoutWords } from "../checkout/words.ts";
import { writingIn } from "../site.ts";
import { addressLines, describeThing } from "./describe.ts";
import { linesOf, orderById } from "./rows.ts";

/** Tells the buyer that their order was sent. `mail` names one email, which goes out once. */
export const sentJob = call("shop.tell_sent", {
  input: { order: Schema.String, mail: Schema.String },
  output: Schema.Void,
});

export const tellSent = Effect.fn("shop.tellSent")(function* ({
  order: id,
  mail,
}: {
  order: string;
  mail: string;
}) {
  const order = yield* orderById(id);
  if (!order || order.email === null) return;
  const { tag, texts } = yield* writingIn(order.language);
  const say = checkoutWords[texts];
  const number = String(order.number);
  const name = order.name ?? "";
  const lines = (yield* linesOf([id])).get(id) ?? [];
  const things = lines
    .map((line) => ({ ...line, quantity: line.quantity - line.returned }))
    .filter(({ quantity }) => quantity > 0);
  const paragraphs = [
    say.sentWhy(name, number),
    things.map(describeThing).join("\n"),
    order.address &&
      [say.sentTo, name, ...addressLines(order.address, tag)].filter(Boolean).join("\n"),
    order.tracking_url && say.track(order.tracking_url),
  ];
  const { send } = yield* Email;
  yield* send({
    to: order.email,
    subject: say.sent(number),
    text: paragraphs.filter(Boolean).join("\n\n"),
    once: `shop:sent:${mail}`,
  }).pipe(
    // The site has no email any more, or the address can't be one.
    Effect.catchTag("Refusal", (refusal) =>
      Effect.logWarning("An email about an order wasn't sent", refusal),
    ),
  );
});
