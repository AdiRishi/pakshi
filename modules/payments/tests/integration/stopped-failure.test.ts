import { expect, it } from "vitest";

import { day } from "../site.ts";
import { bankFeels, buy, replay, payLink, wait, longStory } from "../stopping.ts";
import { silver } from "../subscriptions.ts";

it(
  "renews Silver once by link after an interrupted card decline",
  async () => {
    const outcome = await replay([
      buy(silver),
      bankFeels({ charges: "declined" }),
      wait(32 * day),
      bankFeels({ charges: "paid" }),
      payLink,
      wait(day),
    ]);
    expect(outcome).toMatchObject({
      paid: [1200, 1200],
      back: [],
      plans: [["Silver", "automatic", "2027-05-10T08"]],
      access: [true, false],
    });
  },
  longStory,
);
