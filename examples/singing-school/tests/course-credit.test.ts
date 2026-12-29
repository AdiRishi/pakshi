import { expect, it } from "vitest";

import { buy, join } from "../src/actions";
import { site } from "../src/site";
import { openSchool, placeAfter } from "./school";

const { local, student } = await openSchool({ courses: true });

it("takes the price of a recent course off the first payment of a member", async () => {
  const bala = await student("bala", "GB");
  await local.pay(placeAfter(await bala.run(() => buy({ slug: "first-steps" }))));
  await local.advance("10 days");
  await local.pay(placeAfter(await bala.run(() => join({ every: "year" }))));
  await local.pay(placeAfter(await bala.run(() => join({ every: "month" }))));

  const paid = await bala.run(() => Array.fromAsync(site.payments.all()));
  expect(paid).toHaveLength(2);
  expect(paid.find((payment) => !payment.subscription)?.amount).toMatchObject({
    currency: "GBP",
    minorUnits: 6000,
  });
  expect(paid.find((payment) => payment.subscription)?.amount).toMatchObject({
    currency: "GBP",
    minorUnits: 18000,
  });
  const [next] = await bala.run(() => site.payments.subscriptions());
  expect(next).toMatchObject({ every: "month", amount: { currency: "GBP", minorUnits: 2400 } });
});
