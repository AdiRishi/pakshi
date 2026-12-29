import { expect, it } from "vitest";

import { startFoodBank } from "./food-bank";

const { local, addFood } = await startFoodBank();

it("sends one email on Monday with what is short and what to use soon", async () => {
  await addFood("Tinned fish", [{ left: 2, useBy: "2027-01-12" }]);
  await addFood("Pasta", [{ left: 50 }]);
  await local.advance(new Date("2027-01-04T08:00:00Z"));
  const mondays = await local.emails();
  expect(mondays).toHaveLength(1);
  expect(mondays[0]?.text).toContain("Tinned fish: 2 of 10");
  expect(mondays[0]?.text).toContain("12 Jan 2027: 2 x Tinned fish");
  expect(mondays[0]?.text).not.toContain("Pasta");
  await local.advance(new Date("2027-01-10T23:59:00Z"));
  expect(await local.emails()).toHaveLength(1);
});
