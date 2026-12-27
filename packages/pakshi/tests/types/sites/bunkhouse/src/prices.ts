import { money } from "pakshi";

import type { site } from "./site";

/** `null` if a night has no price yet. */
export async function priceOf(
  rates: Pick<typeof site.data.seasons, "list">,
  stay: { arrives: string; leaves: string; people: number },
) {
  const { arrives, leaves, people } = stay;
  const { items: seasons } = await rates.list({
    where: { starts: { lt: leaves } },
    orderBy: { starts: "desc" },
    limit: 100,
  });
  let total = money(0, "GBP");
  for (
    const day = new Date(arrives);
    day < new Date(leaves);
    day.setUTCDate(day.getUTCDate() + 1)
  ) {
    const season = seasons.find(({ starts }) => starts <= day.toISOString().slice(0, 10));
    if (!season) return null;
    total = money.add(total, money.times(season.nightly, people));
  }
  return total;
}
