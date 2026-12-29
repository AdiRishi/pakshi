import { money } from "pakshi";
import { expect, it } from "vitest";

import { site } from "../../src/site";
import { book, openTrip } from "../../src/trips";
import { local } from "../local";

it("shows the paid booking on the buyer's trip page alone", async () => {
  const { id } = await local.publish("trips", {
    title: "Lighthouse",
    starts: site.at("2027-05-01", "10:00"),
    places: 1,
    price: money(40, "GBP"),
    about: "Three hours at sea.",
  });
  const asha = await local.visitor({ email: "asha@example.com" });
  const ravi = await local.visitor({ email: "ravi@example.com" });
  const answer = await asha.run(() => book({ tripId: id }));
  expect.assert(answer.ok && answer.go);
  await local.pay(answer.go);
  const [booking] = await asha.run(() => site.data.bookings.all());
  expect.assert(booking);
  expect(booking.tripId).toBe(id);
  const page = () => openTrip({ slug: "lighthouse" });
  expect(await asha.run(page)).toMatchObject({ bookingId: booking.id, left: 0 });
  expect(await ravi.run(page)).toMatchObject({ bookingId: null, left: 0 });
});
