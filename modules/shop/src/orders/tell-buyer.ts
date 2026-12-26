import { Email } from "@repo/email";
import { call } from "@repo/module/contract";
import { readerFor } from "@repo/module/runtime";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

import { orderReady, orderSent, readyNews, sentNews } from "./emails.ts";
import { orderById } from "./rows.ts";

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
  const { tell } = yield* Email;
  const sending = {
    to: order.email,
    reader: yield* readerFor(order.language),
    once: `shop:about:${mail}`,
    secret: false,
  } as const;
  yield* (
    about === "sent"
      ? tell(orderSent, yield* sentNews(order), sending)
      : tell(orderReady, yield* readyNews(order), sending)
  ).pipe(
    // The site has no email any more, or the address can't be one.
    Effect.catchTag("Refusal", (refusal) =>
      Effect.logWarning("An email about an order wasn't sent", refusal),
    ),
  );
});
