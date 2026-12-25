import { Email } from "@repo/email";
import { call } from "@repo/runtime/contract";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

import { nameOfThing } from "../checkout/pay.ts";
import { checkoutWords } from "../checkout/words.ts";
import { writingIn } from "../site.ts";
import { linesOf, orderById, type Address } from "./rows.ts";

/** Tells the buyer that their order was sent. */
export const sentJob = call("shop.tell_sent", {
  input: { order: Schema.String },
  output: Schema.Void,
});

export const addressLines = (name: string, address: Address, language: string) => [
  name,
  address.line1,
  address.line2,
  [address.postcode, address.city].filter(Boolean).join(" "),
  address.region,
  new Intl.DisplayNames(language, { type: "region" }).of(address.country) ?? address.country,
];

export const tellSent = Effect.fn("shop.tellSent")(function* ({ order: id }: { order: string }) {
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
    things.map(nameOfThing).join("\n"),
    order.address &&
      [say.sentTo, ...addressLines(name, order.address, tag)].filter(Boolean).join("\n"),
    order.tracking_url && say.track(order.tracking_url),
  ];
  const { send } = yield* Email;
  yield* send({
    to: order.email,
    subject: say.sent(number),
    text: paragraphs.filter(Boolean).join("\n\n"),
    once: `shop:sent:${id}`,
  }).pipe(
    // The site has no email any more, or the address can't be one.
    Effect.catchTag("Refusal", (refusal) =>
      Effect.logWarning("An email about an order wasn't sent", refusal),
    ),
  );
});
