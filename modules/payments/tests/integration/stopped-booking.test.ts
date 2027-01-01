import { expect, it } from "vitest";

import { day } from "../site.ts";
import { buy, cancelBooking, replay, wait, longStory } from "../stopping.ts";

it(
  "refunds a cancelled booking once after an interruption",
  async () => {
    const outcome = await replay([
      buy({ creates: { bookings: [{ day: "2027-04-01" }] }, amount: 2500, title: "A class" }),
      wait(day),
      cancelBooking,
    ]);
    expect(outcome).toMatchObject({
      paid: [2500],
      back: [2500],
      bookings: 0,
      events: ["payment.paid", "refund.approved", "refund.succeeded"],
    });
  },
  longStory,
);
