import { site } from "./site";

/** Everybody who comes to the dinner, with what the caterer has to know. */
export async function readDinners() {
  const counts = new Map<string, number>();
  const allergies = [];
  const comes = { wedding: "Yes" } as const;
  for await (const guest of site.system.data.guests.all({
    where: comes,
    orderBy: { name: "asc" },
    include: { table: true },
  })) {
    const dinner = guest.dinner ?? "Not chosen yet";
    counts.set(dinner, (counts.get(dinner) ?? 0) + 1);
    if (guest.allergies)
      allergies.push({
        name: guest.name,
        table: guest.table?.name ?? "No table yet",
        dinner,
        allergies: guest.allergies,
      });
  }
  return {
    dinners: [...counts]
      .map(([dinner, count]) => ({ dinner, count }))
      .toSorted((one, two) => one.dinner.localeCompare(two.dinner)),
    allergies,
  };
}
