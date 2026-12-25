import { atTime } from "@repo/testing/clock";
import * as Effect from "effect/Effect";
import { describe } from "vitest";

import { answer, inMemory, pretendBank, pretendProvider, secret } from "../../src/pretend/index.ts";
import {
  now,
  providerCases,
  type PretendCompany,
} from "../../src/provider-cases/provider-cases.ts";

function start() {
  const bank = pretendBank(inMemory());
  const run = <A, E>(effect: Effect.Effect<A, E>) => atTime(() => now.getTime(), effect);
  const made = (id: string) =>
    Effect.runSync(bank.checkoutsMade).filter((checkout) => checkout.id === id);
  const company: PretendCompany = {
    answer: (request) => Effect.runPromise(run(answer(bank, request))),
    pay: (id) => Effect.runSync(run(bank.pay(id))),
    payments: (id) => made(id).length,
    amountOf: (id) => String(made(id)[0]?.minor),
    notice: async (id) => {
      const body = JSON.stringify({ about: "checkout", id });
      const encoder = new TextEncoder();
      const algorithm = { name: "HMAC", hash: "SHA-256" };
      const key = await crypto.subtle.importKey("raw", encoder.encode(secret), algorithm, false, [
        "sign",
      ]);
      const signature = await crypto.subtle.sign("HMAC", key, encoder.encode(body));
      const signed = new Uint8Array(signature).toHex();
      return { headers: new Headers({ "pretend-signature": signed }), body };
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
      { currency: "GBP", minor: 1999, asked: "1999" },
      { currency: "JPY", minor: 500, asked: "500" },
    ],
  });
});
