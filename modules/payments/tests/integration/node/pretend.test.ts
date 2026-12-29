import { createHmac } from "node:crypto";

import { atTime } from "@repo/testing/clock";
import * as Effect from "effect/Effect";
import { describe } from "vitest";

import {
  answer,
  inMemory,
  pretendBank,
  pretendProvider,
  secret,
} from "../../../src/pretend/index.ts";
import {
  now,
  providerCases,
  type PretendCompany,
} from "../../../src/provider-cases/provider-cases.ts";

function start() {
  const bank = pretendBank(inMemory());
  const run = <A, E>(effect: Effect.Effect<A, E>) => atTime(() => now.getTime(), effect);
  const made = (id: string) =>
    Effect.runSync(bank.checkoutsMade).filter((checkout) => checkout.id === id);
  const company: PretendCompany = {
    answer: (request) => Effect.runPromise(run(answer(bank, request))),
    pay: (id) => Effect.runSync(run(bank.pay(id))),
    payLater: (id) => Effect.runSync(run(bank.pay(id, { days: 3 }))),
    decline: (id) => Effect.runSync(run(bank.pay(id, { bounces: true }))),
    payments: (id) =>
      made(id).length +
      Effect.runSync(bank.chargesMade).filter((charge) => charge.id === id).length,
    amountOf: (id) => String(made(id)[0]?.minorUnits),
    notice: async (id) => {
      const body = JSON.stringify({ id });
      const signed = createHmac("sha256", secret).update(body).digest("hex");
      return { headers: new Headers({ "pretend-signature": signed }), body };
    },
    get refunds() {
      return Effect.runSync(bank.refundsMade);
    },
  };
  return {
    provider: pretendProvider(),
    withWrongKey: pretendProvider({ key: "wrong-key" }),
    company,
  };
}

describe("the pretend provider", () => {
  providerCases(start, {
    currency: "GBP",
    amounts: [
      { currency: "GBP", minorUnits: 1999, asked: "1999" },
      { currency: "JPY", minorUnits: 500, asked: "500" },
    ],
  });
});
