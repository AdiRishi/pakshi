import { money } from "pakshi";
import { expect, it } from "vitest";

import { book, cancel, openTrip } from "../../src/pages";
import { site } from "../../src/site";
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

it("refunds a sailor until departure and keeps the fare when an old page cancels later", async () => {
  const starts = site.at("2027-05-02", "10:00");
  const { id } = await local.publish("trips", {
    title: "Island picnic",
    starts,
    places: 2,
    price: money(25, "GBP"),
    about: "Lunch ashore.",
  });
  const buy = async (email: string) => {
    const sailor = await local.visitor({ email });
    const answer = await sailor.run(() => book({ tripId: id }));
    expect.assert(answer.ok && answer.go);
    await local.pay(answer.go);
    const [booking] = await sailor.run(() => site.data.bookings.all({ where: { tripId: id } }));
    expect.assert(booking);
    const payments = () => sailor.run(() => Array.fromAsync(site.payments.all()));
    return { sailor, payments, leave: () => sailor.run(() => cancel({ bookingId: booking.id })) };
  };
  const early = await buy("mei@example.com");
  const late = await buy("tom@example.com");

  await local.advance(new Date(starts.getTime() - 60_000));
  expect(await early.leave()).toMatchObject({ ok: true });
  expect(await early.payments()).toMatchObject([{ status: "refunded" }]);

  await local.advance(starts);
  expect(await late.leave()).toMatchObject({ ok: false, code: "too_late" });
  expect(await late.payments()).toMatchObject([{ status: "paid" }]);
  const page = await late.sailor.fetch("/trips/island-picnic");
  expect(page.status).toBe(200);
  const html = await page.text();
  expect(html).toContain("You have a place");
  expect(html).not.toContain("<button");
});
