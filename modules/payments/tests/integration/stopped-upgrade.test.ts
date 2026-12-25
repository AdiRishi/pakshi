import { expect, it } from "vitest";

import { day } from "../site.ts";
import { buy, otherEnds, gold, refundLast, silver, wait, longStory } from "../stopping.ts";

it(
  "ends the same way wherever a Worker is stopped: an upgrade that renews and is refunded",
  async () => {
    const ends = await otherEnds([
      buy(silver),
      wait(15 * day),
      buy(gold),
      wait(20 * day),
      refundLast,
    ]);
    expect(ends).toEqual([]);
  },
  longStory,
);
