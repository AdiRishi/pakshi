import { expect, it } from "vitest";

import { day } from "../site.ts";
import { bankFeels, buy, otherEnds, payLink, silver, wait, longStory } from "../stopping.ts";

it(
  "ends the same way wherever a Worker is stopped: a card that fails and a payment by link",
  async () => {
    const ends = await otherEnds([
      buy(silver),
      bankFeels({ charges: "declined" }),
      wait(32 * day),
      bankFeels({ charges: "paid" }),
      payLink,
      wait(day),
    ]);
    expect(ends).toEqual([]);
  },
  longStory,
);
