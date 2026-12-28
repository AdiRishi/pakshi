import { expect, it } from "vitest";

import { markOutcome, openPacking, pack } from "../src/functions/work";
import { startFoodBank } from "./food-bank";

const { local, ravi, addFood, refer } = await startFoodBank();

it("packs a parcel again after its food went back and staff moved it", async () => {
  const jam = await addFood("Jam", [{ left: 2 }]);
  const { id } = await refer();
  await ravi.run(() => pack({ id, contents: [{ foodId: jam, quantity: 1 }] }));
  expect(await ravi.run(() => markOutcome({ id, status: "Didn't come" }))).toMatchObject({
    ok: true,
  });
  await local.press("referrals", "unpack", id);
  await local.press("referrals", "move", id, { day: "2027-01-06" });
  expect(await local.report("shelves")).toMatchObject([{ food: "Jam", here: 2 }]);
  await local.advance("2 days");
  const read = () => ravi.run(() => openPacking({ id }));
  expect(await read()).toMatchObject({ status: "To pack", packed: [] });
  expect(
    await ravi.run(() => pack({ id, contents: [{ foodId: jam, quantity: 1 }] })),
  ).toMatchObject({ ok: true });
  expect(await read()).toMatchObject({ status: "Packed", packed: [{ food: "Jam", quantity: 1 }] });
  expect(await local.report("shelves")).toMatchObject([{ food: "Jam", here: 1 }]);
});
