import { expect, it } from "vitest";

import { listArrivals, receive, takeBack } from "../src/server/receiving";
import { site } from "../src/site";
import { startFoodBank } from "./food-bank";

const { run, addFood } = await startFoodBank();

it("lets volunteers undo what they wrote down, but nothing that staff added", async () => {
  const foodId = await addFood("Rice", [{ left: 40 }]);
  await run(() => receive({ donor: "", foodId, quantity: 6, useBy: null }, "Ravi"));
  const { arrivals } = await run(listArrivals);
  expect(arrivals).toMatchObject([{ food: "Rice", arrived: 6, untouched: true }]);

  const lots = await run(() => site.system.data.lots.all({ where: { foodId } }));
  await Promise.all(lots.map(({ id }) => run(() => takeBack(id))));
  const kept = await run(() => site.system.data.lots.all({ where: { foodId } }));
  expect(kept).toMatchObject([{ left: 40 }]);
});
