import { refused } from "pakshi";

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
      shelf: food?.shelf,
      untouched: left === arrived,
    })),
  };
}

interface Arrival {
  donor: string;
  foodId: string;
  quantity: number;
  useBy: string | null;
}

export async function receive({ donor, foodId, quantity, useBy }: Arrival, receivedBy: string) {
  if (useBy && useBy < site.today()) return "That date is past. Don't put it on a shelf.";
  await site.system.data.lots.create({
    foodId,
    arrived: quantity,
    left: quantity,
    useBy,
    donor: donor || null,
    receivedBy,
  });
}

/** Undoes a line that was typed wrong today. Nothing older, and nothing that went into a parcel. */
export async function takeBack(id: string) {
  const lot = await site.system.data.lots.get({ id });
  const isFromToday = lot?.receivedBy && lot.createdAt >= site.at(site.today(), "00:00");
  if (!isFromToday) return "Only a member of staff can change this.";
  try {
    await site.system.data.lots.delete(id, { if: { left: lot.arrived } });
  } catch (error) {
    if (refused(error, "condition", "in_use"))
      return "Some of it is in a parcel already. Tell a member of staff.";
    throw error;
  }
}
