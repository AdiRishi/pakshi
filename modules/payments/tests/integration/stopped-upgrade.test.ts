import { expect, it } from "vitest";

import { day } from "../site.ts";
import { buy, replay, refundLast, wait, longStory } from "../stopping.ts";
import { gold, silver } from "../subscriptions.ts";

it(
  "refunds only the Gold renewal after an interrupted upgrade",
  async () => {
    const outcome = await replay([
      buy(silver),
      wait(15 * day),
      buy(gold),
      wait(20 * day),
      refundLast,
    ]);
    expect(outcome).toMatchObject({
      paid: [928, 1200, 3000],
      back: [3000],
      plans: [],
      access: [false, false],
    });
  },
  longStory,
);
