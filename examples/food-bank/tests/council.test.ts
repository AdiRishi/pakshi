import { expect, it } from "vitest";

import { markOutcome, pack } from "../src/functions/work";
import { site } from "../src/site";
import { startFoodBank } from "./food-bank";

const { local, run, ravi, addFood, refer } = await startFoodBank();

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
