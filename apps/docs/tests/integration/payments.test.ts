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
  const page = await buyer.fetch("/courses");
  expect(page.status).toBe(200);
  const html = await page.text();
  expect(html).toContain("Navigation");
  expect(html).toContain("£96.00");

  const reserve = () => book({ courseId: id });
  const sale = await buyer.run(reserve);
  expect.assert(sale.ok && sale.go);
  expect(await next.run(reserve)).toMatchObject({ code: "full" });
  expect(await buyer.run(() => site.data.bookings.all())).toEqual([]);

  await local.publish(
    "courses",
    { title: "Navigation", fee: money(125, "GBP"), places: 1 },
    { id },
  );
  await local.pay(sale.go);
  const [booking] = await buyer.run(() => site.data.bookings.all());
  expect.assert(booking);
  expect(booking.courseId).toBe(id);
  expect(await (await buyer.fetch("/courses")).text()).toContain("Booked");
  const [payment] = await buyer.run(() => Array.fromAsync(site.payments.all()));
  expect.assert(payment);
  expect(payment.amount.text).toBe("£96.00");
  const stranger = await next.fetch(`/courses?payment=${payment.id}`);
  expect(stranger.status).toBe(200);
  expect(await stranger.text()).not.toContain("Booked");

  await local.press("bookings", "refund", booking.id);
  expect(await buyer.run(() => Array.fromAsync(site.payments.all()))).toMatchObject([
    { amount: { text: "£96.00" }, refunds: [{ amount: { text: "£96.00" } }] },
  ]);
  expect(await buyer.run(() => site.data.bookings.all())).toEqual([]);
  expect(await next.run(reserve)).toMatchObject({ ok: true });
});
