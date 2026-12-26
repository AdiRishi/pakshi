import type { RecordOf } from "pakshi";

import { useSoonDays } from "../rules";
import { site } from "../site";

type Lot = RecordOf<typeof site.system.data.lots>;

/** Every food with the lots that may still go into a parcel, oldest date first. */
export async function readStock() {
  const today = site.today();
  const lots: Lot[] = [];
  for await (const lot of site.system.data.lots.all({ where: { left: { gt: 0 } } }))
    if (!lot.useBy || lot.useBy >= today) lots.push(lot);
  // What has no date keeps, so it goes last.
  lots.sort((a, b) => (a.useBy ?? "9999").localeCompare(b.useBy ?? "9999"));

  const foods = await site.system.data.foods.all({ orderBy: { name: "asc" } });
  return foods.map((food) => {
    const own = lots.filter(({ foodId }) => foodId === food.id);
    return { ...food, lots: own, here: own.reduce((sum, { left }) => sum + left, 0) };
  });
}

export type Food = Awaited<ReturnType<typeof readStock>>[number];

/** What is under the number that we want, the emptiest shelf first. */
export async function findShortages() {
  const foods = await readStock();
  return foods
    .filter(({ here, wanted }) => here < wanted)
    .sort((a, b) => a.here / a.wanted - b.here / b.wanted);
}

/** What must be used within ten days, and what is past its date but still on a shelf. */
export async function findUseSoon() {
  const lots = await site.system.data.lots.all({
    where: { left: { gt: 0 }, useBy: { lte: site.today({ days: useSoonDays }) } },
    orderBy: { useBy: "asc" },
    include: { food: true },
  });
  return lots.map(({ useBy, left, food }) => ({
    food: food?.name ?? "",
    shelf: food?.shelf ?? "",
    left,
    useBy: useBy ?? "",
  }));
}

/** Takes the oldest dates first, from as many lots as it needs. */
export function takeOldest(lots: Food["lots"], quantity: number) {
  let missing = quantity;
  return lots.flatMap(({ id, left }) => {
    const taken = Math.min(left, missing);
    missing -= taken;
    return taken > 0 ? [{ lotId: id, quantity: taken }] : [];
  });
}
