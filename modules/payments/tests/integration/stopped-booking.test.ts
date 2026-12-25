import { it } from "vitest";

import { day } from "../site.ts";
import { buy, cancelBooking, expectSameEnd, wait } from "../stopping.ts";

it("ends the same way wherever a Worker is stopped: a booking that is cancelled", async () => {
  await expectSameEnd([
    buy({ creates: { bookings: [{ day: "2027-04-01" }] }, amount: 2500, title: "A class" }),
    wait(day),
    cancelBooking,
  ]);
}, 60_000);
