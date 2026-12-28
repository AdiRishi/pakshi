import { money } from "pakshi";
import { expect, it } from "vitest";

import { book } from "../../src/sales";
import { site } from "../../src/site";
import { local } from "../local";

it("holds the last place during payment and releases it when staff refund the fee", async () => {
  const { id } = await local.publish("courses", {
    title: "Navigation",
    fee: money(96, "GBP"),
    places: 1,
  });
  const buyer = await local.visitor({ email: "asha@example.com" });
  const next = await local.visitor({ email: "ravi@example.com" });
  const reserve = () => book({ courseId: id });
  const sale = await buyer.run(reserve);
  expect.assert(sale.ok && sale.go);
  expect(await next.run(reserve)).toMatchObject({ code: "full" });
  expect(await buyer.run(() => site.data.bookings.all())).toEqual([]);
  await local.pay(sale.go);
  const [booking] = await buyer.run(() => site.data.bookings.all());
  expect.assert(booking);
  expect(booking.courseId).toBe(id);
  await local.press("bookings", "refund", booking.id);
  expect(await buyer.run(() => Array.fromAsync(site.payments.all()))).toMatchObject([
    { amount: { text: "£96.00" }, refunds: [{ amount: { text: "£96.00" } }] },
  ]);
  expect(await buyer.run(() => site.data.bookings.all())).toEqual([]);
  expect(await next.run(reserve)).toMatchObject({ ok: true });
});
