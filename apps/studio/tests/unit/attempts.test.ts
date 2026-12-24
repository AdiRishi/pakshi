import { expect, it } from "vitest";

import { once } from "../../src/attempts.ts";

it("applies a refund once when its reply is lost, and a second one after an answer", async () => {
  const applied = new Map<string, number>();
  let losing = true;
  /** Applies each key once, as the server does. */
  const send = async (amount: number, key: string) => {
    applied.set(key, amount);
    if (losing) throw new Error("lost reply");
    return "done";
  };
  await expect(once("refund", 500, send)).rejects.toThrow("lost reply");
  losing = false;
  await once("refund", 500, send);
  expect([...applied.values()]).toEqual([500]);
  await once("refund", 500, send);
  expect([...applied.values()]).toEqual([500, 500]);
});
