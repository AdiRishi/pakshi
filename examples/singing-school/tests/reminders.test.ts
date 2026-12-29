import { expect, it } from "vitest";

import { book, cancelVisit } from "../src/actions";
import { site } from "../src/site";
import { inChennai, openSchool, placeAfter } from "./school";

const { local, student, publishClass } = await openSchool();
const timeZone = "America/Toronto";

it("sends the link the day before and an hour before, and gives no money back on the last day", async () => {
  const late = await publishClass("Late voices", "2026-12-07");
  const omar = await student("omar", "CA");
  const sale = await omar.run(() => book({ ...late, who: "Omar", timeZone }));
  await local.pay(placeAfter(sale));
  const links = async () =>
    (await local.emails()).filter(
      ({ to, text }) =>
        to === "omar@example.com" && text.includes("https://zoom.example/late-voices"),
    );

  await local.advance(inChennai("2026-12-06", "18:29"));
  expect(await links()).toHaveLength(0);
  await local.advance(inChennai("2026-12-06", "18:30"));
  expect(await links()).toHaveLength(1);
  await local.advance(inChennai("2026-12-07", "17:29"));
  expect(await links()).toHaveLength(1);
  await local.advance(inChennai("2026-12-07", "17:30"));
  expect(await links()).toHaveLength(2);

  const [booking] = await omar.run(() => site.data.bookings.all());
  expect.assert(booking);
  await omar.run(() => cancelVisit({ kind: "class", id: booking.id }));
  expect(await omar.run(() => site.data.bookings.count())).toBe(0);
  expect(await omar.run(() => Array.fromAsync(site.payments.all()))).toMatchObject([
    { status: "paid", refunded: null, refunds: [] },
  ]);
});
