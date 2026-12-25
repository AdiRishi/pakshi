import { expect, it } from "vitest";

import { day } from "../site.ts";
import { buy, otherEnds, gold, silver, stopPlan, wait, longStory } from "../stopping.ts";

it(
  "ends the same way wherever a Worker is stopped: a smaller plan that waits, starts and ends",
  async () => {
    const ends = await otherEnds([
      buy(gold),
      buy(silver),
      wait(32 * day),
      stopPlan,
      wait(35 * day),
    ]);
    expect(ends).toEqual([]);
  },
  longStory,
);
