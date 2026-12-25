import { expect, it } from "vitest";

import { browserOf, checkBooks, listOf } from "../people.ts";
import { day, openSite } from "../site.ts";

const place = { creates: { bookings: [{ day: "2027-04-01" }] } };

it("holds a place, sells it, and tells the site and the buyer once", async () => {
  const site = await openSite();
  const guest = browserOf(site, null, "guest-1");
  const { id, url } = await guest.start({ ...place, title: "A class", amount: 2500 });
  expect(url).toMatch(/^https:\/\/school\.example\/pakshi\/pay\/[0-9a-f]{40}$/u);
  expect(await listOf(site, "bookings")).toEqual([]);

  const page = await guest.get(url);
  expect(page.text).toContain("£25.00");
  const back = await guest.payAt(url, { answers: { email: "asha@home.example" } });
  expect(back.location).toBe(`/thanks?payment=${id}`);
  expect(await listOf(site, "bookings")).toMatchObject([{ day: "2027-04-01", paymentId: id }]);
  expect(await guest.payment(id)).toMatchObject({
    status: "paid",
    amount: { $money: [2500, "GBP"] },
    buyer: { email: "asha@home.example" },
  });
  expect(site.events).toMatchObject([
    {
      name: "payment.paid",
      event: { payment: { id }, created: { bookings: [{ paymentId: id }] } },
    },
  ]);
  expect(site.emails).toMatchObject([
    { to: "asha@home.example", subject: "Your receipt: A class" },
  ]);
  await site.advance(3 * day);
  expect(site.events).toHaveLength(1);
  expect(site.emails).toHaveLength(1);
  expect(site.failures).toEqual([]);
  const { bank, ours } = await checkBooks(site);
  expect(ours).toEqual(bank);
});
