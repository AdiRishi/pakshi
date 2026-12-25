import { expect, it } from "vitest";

import { day } from "../site.ts";
import { buy, cancelBooking, otherEnds, wait, longStory } from "../stopping.ts";

it(
  "ends the same way wherever a Worker is stopped: a booking that is cancelled",
  async () => {
    const ends = await otherEnds([
      buy({ creates: { bookings: [{ day: "2027-04-01" }] }, amount: 2500, title: "A class" }),
      wait(day),
      cancelBooking,
    ]);
    expect(ends).toEqual([]);
  },
  longStory,
);
