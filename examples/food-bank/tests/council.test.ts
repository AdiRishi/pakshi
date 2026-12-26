import { expect, it } from "vitest";

import { markOutcome, pack } from "../src/functions/work";
import { site } from "../src/site";
import { startFoodBank } from "./food-bank";

const { local, run, ravi, addFood, refer } = await startFoodBank();

const findFamily = (id: string) => run(() => site.system.data.referrals.get({ id }));

it("counts a family for the council in the night after its parcel", async () => {
  const { id } = await refer({ postcode: "PL19 8AA", adults: 1, ages: "4" });
  const foodId = await addFood("Rice", [{ left: 1 }]);
  await ravi.run(() => pack({ id, contents: [{ foodId, quantity: 1 }] }));
  await ravi.run(() => markOutcome({ id, status: "Handed over" }));
  await local.advance("1 day");
  expect(
    await run(() => site.system.data.council.get({ quarter: "2027 Q1", area: "PL19" })),
  ).toMatchObject({ households: 1, adults: 1, children: 1 });
});

it("forgets a family after eleven months, and keeps what the council got", async () => {
  const tomorrow = { day: "2027-01-05" };
  const [old, newer] = [await refer(tomorrow), await refer(tomorrow)];
  await run(async () => {
    await site.system.data.referrals.update(old.id, { day: "2026-02-01" });
    await site.system.data.referrals.update(newer.id, { day: "2026-02-20" });
    await site.system.data.council.create({
      quarter: "2026 Q1",
      area: "PL18",
      households: 1,
      adults: 2,
      children: 2,
    });
  });
  await local.advance("1 day");
  expect(await findFamily(old.id)).toBeNull();
  expect(await findFamily(newer.id)).not.toBeNull();
  expect(
    await run(() => site.system.data.council.get({ quarter: "2026 Q1", area: "PL18" })),
  ).not.toBeNull();
});
