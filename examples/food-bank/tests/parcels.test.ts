import { expect, it } from "vitest";

import { openPacking, pack } from "../src/functions/work";
import { site } from "../src/site";
import { startFoodBank } from "./food-bank";

const { local, run, ravi, addFood, refer } = await startFoodBank();

const jo = await local.visitor({ email: "jo@example.com", name: "Jo", warehouse: true });

const countLeft = (foodId: string) =>
  run(async () => {
    const lots = await site.system.data.lots.all({ where: { foodId }, orderBy: { useBy: "asc" } });
    return lots.map(({ left }) => left);
  });

it("gives the last box to one of two volunteers who pack at the same moment", async () => {
  const nappies = await addFood("Nappies", [{ left: 1 }]);
  const first = await refer();
  const second = await refer();
  const contents = [{ foodId: nappies, quantity: 1 }];
  const answers = await Promise.all([
    ravi.run(() => pack({ id: first.id, contents })),
    jo.run(() => pack({ id: second.id, contents })),
  ]);
  expect(answers.map((answer) => (answer.ok ? "packed" : answer.code)).sort()).toEqual([
    "packed",
    "short",
  ]);
  expect(await countLeft(nappies)).toEqual([0]);
  const [packed, waiting] = answers[0].ok ? [first, second] : [second, first];
  expect(await ravi.run(() => openPacking({ id: packed.id }))).toMatchObject({
    status: "Packed",
    packed: [{ food: "Nappies", quantity: 1 }],
  });
  expect(await jo.run(() => openPacking({ id: waiting.id }))).toMatchObject({
    status: "To pack",
    packed: [],
  });
});

it("deducts the food only once when two volunteers pack the same parcel", async () => {
  const foodId = await addFood("Tuna", [{ left: 6 }]);
  const { id } = await refer();
  const contents = [{ foodId, quantity: 2 }];
  const answers = await Promise.all(
    [ravi, jo].map((person) => person.run(() => pack({ id, contents }))),
  );
  expect(answers.map((answer) => (answer.ok ? "packed" : answer.code)).sort()).toEqual([
    "condition",
    "packed",
  ]);
  expect(await local.report("shelves")).toContainEqual(
    expect.objectContaining({ food: "Tuna", here: 4 }),
  );
  expect(await ravi.run(() => openPacking({ id }))).toMatchObject({
    status: "Packed",
    packed: [{ food: "Tuna", quantity: 2 }],
  });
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
  const { id } = await refer({ day: "2027-01-05" });
  await expect(ravi.run(() => openPacking({ id }))).rejects.toMatchObject({ isNotFound: true });
});

it("checks the family's latest restrictions before taking anything off the shelves", async () => {
  const nuts = await addFood("Nut bars", [{ left: 3 }], { perParcel: 1, contains: ["Nuts"] });
  const pears = await addFood("Pears", [{ left: 4 }], { perParcel: 2 });
  const { id } = await refer();
  const read = () => ravi.run(() => openPacking({ id }));
  const { foods } = await read();
  const contents = foods
    .filter((food) => food.id === nuts || food.id === pears)
    .map(({ id: foodId, suggested }) => ({ foodId, quantity: suggested }));
  await run(() => site.system.data.referrals.update(id, { cannotEat: ["Nuts"] }));

  expect(await ravi.run(() => pack({ id, contents }))).toMatchObject({ code: "unsuitable" });
  expect(await read()).toMatchObject({ status: "To pack", packed: [], cannotEat: ["Nuts"] });
  expect(await countLeft(nuts)).toEqual([3]);
  expect(await countLeft(pears)).toEqual([4]);

  const corrected = [{ foodId: pears, quantity: 2 }];
  expect(await ravi.run(() => pack({ id, contents: corrected }))).toMatchObject({ ok: true });
  expect(await read()).toMatchObject({
    status: "Packed",
    packed: [{ food: "Pears", quantity: 2 }],
  });
  expect(await countLeft(pears)).toEqual([2]);
});
