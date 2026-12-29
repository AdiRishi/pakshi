import { site } from "../site";

export async function listArrivals() {
  const newestFirst = { orderBy: { createdAt: "desc" } } as const;
  const [foods, { items: lately }, arrivals] = await Promise.all([
    site.system.data.foods.all({ orderBy: { name: "asc" } }),
    site.system.data.lots.list({ ...newestFirst, where: { donor: { not: null } }, limit: 100 }),
    // What volunteers wrote down today, and not what staff added or imported.
    site.system.data.lots.all({
      ...newestFirst,
      where: { createdAt: { gte: site.at(site.today(), "00:00") }, receivedBy: { not: null } },
      include: { food: true },
    }),
  ]);
  return {
    today: site.today(),
    foods: foods.map(({ id, name, shelf }) => ({ id, name, shelf })),
    donors: [...new Set(lately.flatMap(({ donor }) => donor ?? []))].sort(),
    arrivals: arrivals.map(({ id, arrived, left, useBy, donor, food }) => ({
      id,
      arrived,
      useBy,
      donor,
      food: food?.name,
      place: food && { shelf: food.shelf, container: food.container, picture: food.picture },
      untouched: left === arrived,
    })),
  };
}

interface Arrival {
  donor: string | null;
  foodId: string;
  quantity: number;
  useBy: string | null;
}

export async function receive({ donor, foodId, quantity, useBy }: Arrival, receivedBy: string) {
  await site.system.data.lots.create({
    foodId,
    arrived: quantity,
    left: quantity,
    useBy,
    donor,
    receivedBy,
  });
}

/**
 * Undoes a line that was typed wrong today. For anything older it does nothing and returns `false`, and
 * it refuses once some of it went into a parcel.
 */
export async function takeBack(id: string) {
  const lot = await site.system.data.lots.get({ id });
  const isFromToday = lot?.receivedBy && lot.createdAt >= site.at(site.today(), "00:00");
  if (!isFromToday) return false;
  await site.system.data.lots.delete(id, { if: { left: lot.arrived } });
  return true;
}
