import { expect, it } from "vitest";

import { openReceiving, receiveFood, takeBackFood } from "../src/functions/work";
import { site } from "../src/site";
import { startFoodBank } from "./food-bank";

const { run, ravi, addFood } = await startFoodBank();

it("lets volunteers undo what they wrote down, but nothing that staff added", async () => {
  const foodId = await addFood("Rice", [{ left: 40 }]);
  await ravi.run(() => receiveFood({ foodId, quantity: 6 }));
  const { arrivals } = await ravi.run(() => openReceiving());
  expect(arrivals).toMatchObject([{ food: "Rice", arrived: 6, untouched: true }]);

  const lots = await run(() => site.system.data.lots.all({ where: { foodId } }));
  await Promise.all(lots.map(({ id }) => ravi.run(() => takeBackFood({ id }))));
  const kept = await run(() => site.system.data.lots.all({ where: { foodId } }));
  expect(kept).toMatchObject([{ left: 40 }]);
});
