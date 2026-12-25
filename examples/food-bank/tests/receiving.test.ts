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

  const { items } = await run(() => site.data.lots.list({ where: { foodId } }));
  await Promise.all(items.map(({ id }) => run(() => takeBack(id))));
  const { items: kept } = await run(() => site.data.lots.list({ where: { foodId } }));
  expect(kept).toMatchObject([{ left: 40 }]);
});
