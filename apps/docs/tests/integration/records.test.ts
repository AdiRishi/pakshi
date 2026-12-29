import { expect, it } from "vitest";

import { cancel, mine, reserve } from "../../src/bookings";
import { site } from "../../src/site";
import { local } from "../local";

it("offers the last place to another member only after its owner cancels", async () => {
  const { id: tripId } = await local.publish("trips", {
    title: "Lighthouse",
    starts: site.at("2027-05-01", "10:00"),
    places: 1,
  });
  const first = await local.visitor({ email: "jo@example.com" });
  const next = await local.visitor({ email: "ada@example.com" });
  await first.run(() => reserve({ tripId }));
  const [booking] = await first.run(() => mine());
  expect.assert(booking);
  await next.run(() => cancel({ id: booking.id }));
  expect(await next.run(() => reserve({ tripId }))).toMatchObject({ code: "full" });
  await first.run(() => cancel({ id: booking.id }));
  await next.run(() => reserve({ tripId }));
  expect(await next.run(() => mine())).toMatchObject([{ tripId, trip: { title: "Lighthouse" } }]);
});
