import { day } from "@repo/definition/values";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import type { SqlError } from "effect/sql/SqlError";

import { Charge, Checkout, Refund, type PretendBank } from "./bank.ts";

export const address = "https://bank.invalid/";
export const secret = "pretend";

const { id, minorUnits, currency, title, returnUrl, email, expiresAt, saves, quotedAt } =
  Checkout.fields;
const NewCheckout = Schema.fromJsonString(
  Schema.Struct({ id, minorUnits, currency, title, returnUrl, email, expiresAt, saves, quotedAt }),
);
const NewCharge = Schema.fromJsonString(
  Schema.Struct({ id, minorUnits, currency, method: Charge.fields.method }),
);
const NewRefund = Schema.fromJsonString(
  Schema.Struct({ id, payment: Refund.fields.payment, minorUnits, currency }),
);

const no = (message: string, status = 400) => Response.json({ message }, { status });

/** Answers the questions of the pretend provider as a company on the internet would. */
export const answer = Effect.fn("PretendBank.answer")(function* (
  bank: PretendBank,
  request: Request,
): Effect.fn.Return<Response, SqlError> {
  if (request.headers.get("Authorization") !== `Bearer ${secret}`) return no("Wrong key", 401);
  const mood = yield* bank.mood;
  if (!mood.answers) return no("Out of order", 503);
  const now = yield* Clock.currentTimeMillis;
  const url = new URL(request.url);
  const [kind = "", first = "", second = ""] = url.pathname.slice(1).split("/");
  const body = yield* Effect.promise(() => request.text());
  const read = <A>(schema: Schema.Codec<A, string>) =>
    Schema.decodeEffect(schema)(body).pipe(Effect.orDie);

  switch (`${request.method} ${kind}`) {
    case "GET account":
      return Response.json({});
    case "POST checkouts": {
      if (second === "close") {
        if (mood.closes) yield* bank.closeCheckout(first);
        return Response.json({ closes: mood.closes });
      }
      const asked = yield* read(NewCheckout);
      const blank = { madeAt: now, closed: false, paidAt: null, arrivesAt: null, bounces: false };
      yield* bank.openCheckout({ ...asked, ...blank });
      return Response.json(yield* bank.findCheckout(asked.id));
    }
    case "GET checkouts":
      return Response.json(yield* bank.findCheckout(first));
    case "POST charges": {
      const asked = yield* read(NewCharge);
      const arrivesAt = now + mood.chargeDays * day;
      yield* bank.makeCharge({ ...asked, madeAt: now, arrivesAt, outcome: mood.charges });
      return Response.json(yield* bank.findCharge(asked.id));
    }
    case "GET charges":
      return Response.json(yield* bank.findCharge(first));
    case "POST refunds": {
      const asked = yield* read(NewRefund);
      if (mood.refunds === "refused") return no("This card is closed.");
      const fails = mood.refunds === "bounce";
      if (!(yield* bank.refund({ ...asked, why: "refund", ours: true, fails })))
        return no("That is more than was paid.");
      return Response.json(yield* bank.findRefund(asked.id));
    }
    case "GET refunds":
      return Response.json(first ? yield* bank.findRefund(first) : yield* bank.refundsMade);
    case "GET history":
      return Response.json({
        checkouts: yield* bank.checkoutsMade,
        charges: yield* bank.chargesMade,
        refunds: yield* bank.refundsMade,
      });
    default:
      return no("Not found", 404);
  }
});
