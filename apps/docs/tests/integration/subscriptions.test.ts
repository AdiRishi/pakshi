import { expect, it } from "vitest";

import { join, membership } from "../../src/membership";
import { site } from "../../src/site";
import { local } from "../local";

it("charges £120 only once when a reader chooses annual billing before paying the monthly offer", async () => {
  const reader = await local.visitor({ email: "ada@example.com" });
  const monthly = await reader.run(() => join({ every: "month" }));
  expect.assert(monthly.ok && monthly.go);
  const annual = await reader.run(() => join({ every: "year" }));
  expect.assert(annual.ok && annual.go);
  await local.pay(annual.go);
  await local.advance("34 days");

  expect(await reader.run(() => Array.fromAsync(site.payments.all()))).toMatchObject([
    { amount: { text: "£120.00" } },
  ]);
  expect(await reader.run(() => site.payments.subscriptions())).toMatchObject([
    { every: "year", amount: { text: "£120.00" }, renewal: "provider" },
  ]);
});

it("credits unused time and stops monthly charges when a paying member switches to annual billing", async () => {
  const reader = await local.visitor({ email: "jo@example.com" });
  const buy = async (every: "month" | "year") => {
    const sale = await reader.run(() => join({ every }));
    expect.assert(sale.ok && sale.go);
    await local.pay(sale.go);
  };

  await buy("month");
  await local.advance("10 minutes");
  await buy("year");
  await local.advance("34 days");

  expect(await reader.run(() => Array.fromAsync(site.payments.all()))).toMatchObject([
    { amount: { text: "£12.00" } },
    { amount: { text: "£108.01" } },
  ]);
  const { plan } = await reader.run(() => membership());
  expect(plan).toMatchObject({ every: "year", amount: { text: "£120.00" }, renewal: "provider" });
  expect(plan?.paidUntil.getUTCFullYear()).toBe(2028);
});
