import { quarterOf } from "../calendar";
import { keepFamilyDays } from "../rules";
import { site } from "../site";

/**
 * Counts each family once in a quarter, also if it came more often. The numbers are stored, because
 * the families they come from are deleted later.
 */
async function countQuarter({ name: quarter, from, until }: ReturnType<typeof quarterOf>) {
  const families = new Map<string, { area: string; adults: number; children: number }>();
  const visits = site.data.referrals.all({
    where: { status: "Handed over", day: { gte: from, lt: until } },
    orderBy: { day: "asc" },
    withPrivate: true,
  });
  for await (const { phone, postcode, adults, children } of visits)
    families.set(phone, {
      area: postcode.split(" ")[0] ?? postcode,
      adults,
      children: children?.length ?? 0,
    });

  const byArea = Map.groupBy(families.values(), ({ area }) => area);
  for (const [area, own] of byArea)
    await site.data.council.upsert(
      { quarter, area },
      {
        households: own.length,
        adults: own.reduce((sum, { adults }) => sum + adults, 0),
        children: own.reduce((sum, { children }) => sum + children, 0),
      },
    );
  // An area disappears when staff correct its only parcel.
  for await (const { id, area } of site.data.council.all({ where: { quarter } }))
    if (!byArea.has(area)) await site.data.council.delete(id);
}

/** This quarter, and the one before it, which staff may still have corrected. */
export async function countForCouncil() {
  const current = quarterOf(site.today());
  await countQuarter(current);
  await countQuarter(quarterOf(current.lastDayBefore));
}

export async function forgetFamilies() {
  const old = site.data.referrals.all({
    where: { day: { lt: site.today({ days: -keepFamilyDays }) } },
  });
  for await (const { id } of old) await site.data.referrals.delete(id);
}
