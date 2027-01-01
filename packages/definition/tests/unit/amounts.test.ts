import * as Schema from "effect/Schema";
import { expect, it } from "vitest";

import { fromWire } from "../../src/numbers/server.ts";
import { math } from "../../src/numbers/site.ts";
import { wireMoney } from "../../src/wire.ts";
import { WireMoney } from "../../src/wire/wire-schema.ts";

const read = Schema.decodeUnknownSync(WireMoney);

it("carries an amount through a message as it was", () => {
  for (const currency of ["GBP", "JPY", "KWD", "CLF"])
    for (const units of [0, 1, 1250, Number.MAX_SAFE_INTEGER]) {
      const sent = { $money: [units, currency] };
      const received = read(JSON.parse(JSON.stringify(wireMoney(units, currency))));
      expect(received).toEqual(sent);
      expect(fromWire(received).wire).toEqual(sent);
      expect(math.fromWire(received).wire).toEqual(sent);
    }
});

it("writes and reads no amount that JSON or a number would change", () => {
  for (const wrong of [Number.NaN, Number.POSITIVE_INFINITY, 0.5, Number.MAX_SAFE_INTEGER + 1]) {
    expect(() => wireMoney(wrong, "GBP")).toThrow("whole number");
    expect(() => read({ $money: [wrong, "GBP"] })).toThrow("Expected");
  }
  // A member of staff who may not see it gets this, and it is no amount of zero.
  expect(() => read({ $money: null })).toThrow("Expected");
});
