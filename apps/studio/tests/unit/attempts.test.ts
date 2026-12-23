import { expect, it } from "vitest";

import { once } from "../../src/attempts.ts";

/** Applies each key once, as the server does, and can lose its reply. */
function server() {
  const applied = new Map<string, number>();
  let losing = true;
  return {
    applied,
    answer: () => {
      losing = false;
    },
    send: async (amount: number, key: string) => {
      applied.set(key, amount);
      if (losing) throw new Error("lost reply");
      return "done";
    },
  };
}

it("applies a refund once when the first reply is lost", async () => {
  const { applied, answer, send } = server();
  await expect(once("lost", 500, send)).rejects.toThrow("lost reply");
  answer();
  await once("lost", 500, send);
  expect([...applied.values()]).toEqual([500]);
});

it("applies a second refund of the same amount after the first was answered", async () => {
  const { applied, answer, send } = server();
  answer();
  await once("repeat", 500, send);
  await once("repeat", 500, send);
  expect([...applied.values()]).toEqual([500, 500]);
});
