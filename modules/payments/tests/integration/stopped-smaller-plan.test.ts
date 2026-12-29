import { expect, it } from "vitest";

import { day } from "../site.ts";
import { buy, replay, stopPlan, wait, longStory } from "../stopping.ts";
import { gold, silver } from "../subscriptions.ts";

it(
  "keeps the downgrade cancelled after an interruption",
  async () => {
    const outcome = await replay([
      buy(gold),
      buy(silver),
      wait(32 * day),
      stopPlan,
      wait(35 * day),
    ]);
    expect(outcome).toMatchObject({
      paid: [1200, 3000],
      back: [],
      plans: [],
      access: [false, false],
    });
  },
  longStory,
);
