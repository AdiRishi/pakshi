import { Email } from "@repo/email";
import { call } from "@repo/module/contract";
import { Call, Database, Jobs, readerFor, log } from "@repo/module/runtime";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

import { toldOf } from "../rules/returns.ts";
import { draftStatus } from "./draft-payment.ts";
import {
  draftLink,
  orderLink,
  orderExpected,
  expectedNews,
  orderNews,
  orderPlaced,
  orderReady,
  orderRevised,
  orderProposal,
  orderReturn,
  revisedNews,
  orderSent,
  orderUnpaid,
  placedNews,
  proposalNews,
  readyNews,
  sentNews,
} from "./emails.ts";
import { parcelById } from "./parcels.ts";
import { latestProposal } from "./proposals.ts";
import { requestsOf } from "./requests.ts";
import { costOf, itemsIn, linesOfOrder, orderById } from "./rows.ts";

/** What happened, and the parcel that it happened to, if it is about one. */
const About = Schema.Union([
  Schema.Struct({
    about: Schema.Literal("proposal"),
    parcel: Schema.Null,
    proposal: Schema.String,
  }),
  Schema.Struct({ about: Schema.Literal("return"), parcel: Schema.Null, request: Schema.String }),
  Schema.Struct({ about: Schema.Literal("draft"), parcel: Schema.Null, payment: Schema.String }),
  Schema.Struct({ about: Schema.Literal("expected"), parcel: Schema.Null, variant: Schema.String }),
  Schema.Struct({ about: Schema.Literals(["sent", "ready"]), parcel: Schema.String }),
  Schema.Struct({
    about: Schema.Literals(["placed", "unpaid", "link", "revised"]),
    parcel: Schema.Null,
  }),
]);
type About = typeof About.Type;

/**
 * Tells the buyer that their order is there, that a parcel was sent, that they can come for their order,
 * that it ended unpaid, or that it has a new link.
 * `mail` names one email, which goes out once.
 */
export const tellBuyerJob = call("shop.tell_buyer", {
  input: { order: Schema.String, what: About, mail: Schema.String },
  output: Schema.Void,
});

/** How long somebody can take a step back before the buyer hears of it. */
const mindChanges = 30_000;

/** Emails the buyer once a batch is saved, or a little later. */
export const emailBuyer = Effect.fnUntraced(function* (
  order: string,
  what: About,
  { canTakeBack, mail }: { canTakeBack?: boolean | undefined; mail?: string } = {},
) {
  const at = canTakeBack && new Date((yield* Clock.currentTimeMillis) + mindChanges);
  const email = { order, what, mail: mail ?? crypto.randomUUID() };
  const jobs = yield* Jobs;
  const key =
    what.about === "return"
      ? `return:${what.request}`
      : what.about === "expected"
        ? JSON.stringify([order, what.variant])
        : `${what.parcel ?? order} ${what.about}`;
  return yield* jobs.save(tellBuyerJob, email, { key, ...(at && { at }) });
});

export const tellBuyer = Effect.fn("shop.tellBuyer")(function* ({
  order: id,
  what,
  mail,
}: {
  order: string;
  what: About;
  mail: string;
}) {
  const order = yield* orderById(id);
  if (!order || order.email === null) return;
  // Staff can have taken the step back since, and then it isn't true any more.
  const expected =
    what.about === "draft" ? "draft" : what.about === "unpaid" ? "cancelled" : "placed";
  // A return can still be open after the order was cancelled. It checks its own state below.
  if (what.about !== "link" && what.about !== "return" && order.status !== expected) return;
  const { tell } = yield* Email;
  const sending = {
    to: order.email,
    reader: yield* readerFor(order.language),
    once: `shop:about:${mail}`,
    secret: false,
  } as const;
  const send = Effect.gen(function* () {
    if (what.about === "proposal") {
      const edit = yield* latestProposal(id, yield* Clock.currentTimeMillis);
      if (edit?.status !== "pending" || edit.proposal !== what.proposal) return;
      return yield* tell(orderProposal, yield* proposalNews(order), sending);
    }
    if (what.about === "return") {
      const request = (yield* requestsOf(id)).find((row) => row.id === what.request);
      if (!request || request.state === "pending") return;
      const isCancelled = order.status === "cancelled";
      if (isCancelled && request.state !== "declined") return;
      return yield* tell(
        orderReturn,
        {
          ...(yield* orderNews(order)),
          things: request.things,
          ...toldOf(request, isCancelled),
          message: request.message,
          deduction: request.deduction,
          currency: order.currency,
          shipping: request.shipping,
        },
        sending,
      );
    }
    if (what.about === "revised")
      return yield* tell(orderRevised, yield* revisedNews(order), sending);
    if (what.about === "draft") {
      if (what.payment !== order.payment_id) return;
      const payment = yield* draftStatus(order);
      if (!payment.url) return;
      const lines = yield* linesOfOrder(id);
      return yield* tell(
        draftLink,
        {
          name: order.name ?? "",
          things: itemsIn(lines),
          url: payment.url,
          total: costOf(lines).total,
          amount: payment.amount,
          until: payment.heldUntil,
          timeZone: (yield* Call).release.definition.timeZone,
          currency: order.currency,
        },
        sending,
      );
    }
    if (what.about === "placed") return yield* tell(orderPlaced, yield* placedNews(order), sending);
    if (what.about === "expected") {
      const news = yield* expectedNews(order, what.variant);
      if (news) yield* tell(orderExpected, news, sending);
      return;
    }
    if (what.parcel === null) {
      const about = what.about === "unpaid" ? orderUnpaid : orderLink;
      return yield* tell(about, yield* orderNews(order), sending);
    }
    const parcel = yield* parcelById(id, what.parcel);
    if (parcel?.state !== (what.about === "sent" ? "sent" : "packed")) return;
    if (what.about === "ready" && (order.released_at === null || parcel.told_at !== null)) return;
    yield* what.about === "sent"
      ? tell(orderSent, yield* sentNews(order, parcel), sending)
      : tell(orderReady, yield* readyNews(order), sending);
    const { sql } = yield* Database;
    yield* sql`UPDATE shop_parcels SET told_at = ${yield* Clock.currentTimeMillis}
      WHERE id = ${parcel.id}`;
  });
  yield* send.pipe(
    // The site has no email any more, or the address can't be one.
    Effect.catchTag("Refusal", (refusal) =>
      log.warning("An email about an order wasn't sent", refusal),
    ),
  );
});
