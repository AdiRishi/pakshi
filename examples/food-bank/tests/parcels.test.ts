import { expect, it } from "vitest";

import { markOutcome, openPacking, pack } from "../src/functions/work";
import { site } from "../src/site";
import { startFoodBank } from "./food-bank";

const { local, run, ravi, addFood, sendFamily, newest, refer } = await startFoodBank();

const countLeft = (foodId: string) =>
  run(async () => {
    const lots = await site.system.data.lots.all({ where: { foodId }, orderBy: { useBy: "asc" } });
    return lots.map(({ left }) => left);
  });

it("gives the last box to one of two volunteers who pack at the same moment", async () => {
  const nappies = await addFood("Nappies", [{ left: 1 }]);
  const parcels = [await refer(), await refer()];
  const contents = [{ foodId: nappies, quantity: 1 }];
  const answers = await ravi.run(() =>
    Promise.all(parcels.map(({ id }) => pack({ id, contents }))),
  );
  expect(answers.filter(({ ok }) => ok)).toHaveLength(1);
  expect(answers).toContainEqual(
    expect.objectContaining({
      code: "short",
      message: expect.stringContaining("There is no Nappies left."),
    }),
  );
  expect(await countLeft(nappies)).toEqual([0]);
  const saved = await run(() =>
    Promise.all(parcels.map(({ id }) => site.system.data.referrals.get({ id }))),
  );
  expect(new Set(saved.map((parcel) => parcel?.status))).toEqual(new Set(["Packed", "To pack"]));
});

it("takes the oldest dates first, and never what is past its date", async () => {
  const soup = await addFood("Soup", [
    { left: 5, useBy: "2027-01-03" },
    { left: 5, useBy: "2027-03-01" },
    { left: 3, useBy: "2027-01-04" },
  ]);
  const { id } = await refer();
  await ravi.run(() => pack({ id, contents: [{ foodId: soup, quantity: 4 }] }));
  expect(await countLeft(soup)).toEqual([5, 0, 4]);

  await local.press("referrals", "unpack", id);
  expect(await countLeft(soup)).toEqual([5, 3, 5]);
});

it("doesn't suggest what a family can't eat or can't cook", async () => {
  await addFood("Peanut butter", [{ left: 9 }], { perParcel: 1, contains: ["Nuts"] });
  await addFood("Dried beans", [{ left: 9 }], { perParcel: 1, needs: ["Cooker"] });
  await addFood("Rice pudding", [{ left: 99 }], { perPerson: 2 });
  const { id } = await refer({ cannotEat: ["Nuts"], noCooker: true });
  const { foods } = await ravi.run(() => openPacking({ id }));
  const suggested = Object.fromEntries(foods.map((food) => [food.name, food.suggested]));
  expect(suggested).toMatchObject({ "Peanut butter": 0, "Dried beans": 0, "Rice pudding": 8 });
});

it("shows volunteers only the parcels of today", async () => {
  await sendFamily({ day: "2027-01-05" });
  const { id } = await newest();
  await expect(ravi.run(() => openPacking({ id }))).rejects.toMatchObject({ isNotFound: true });
});

it("packs a parcel again after its food went back and staff moved it", async () => {
  const jam = await addFood("Jam", [{ left: 2 }]);
  const { id } = await refer();
  await ravi.run(() => pack({ id, contents: [{ foodId: jam, quantity: 1 }] }));
  await ravi.run(() => markOutcome({ id, status: "Didn't come" }));
  await local.press("referrals", "unpack", id);
  await local.press("referrals", "move", id, { day: "2027-01-06" });
  expect(await run(() => site.system.data.referrals.get({ id }))).toMatchObject({
    status: "To pack",
    day: "2027-01-06",
  });
});
