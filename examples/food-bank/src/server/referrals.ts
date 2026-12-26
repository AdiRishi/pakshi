import { refused } from "pakshi";

import { halfYearBefore, weekdayOf } from "../calendar";
import type { Family } from "../family";
import { collects, keepFamilyDays, visitsPerHalfYear, waiting, vans, type Van } from "../rules";
import { site } from "../site";

/** The days that a partner can choose in the next two weeks. */
export async function findDays() {
  const { openDays, deliveryDays, closed } = await site.data.info.get();
  const closedDays = new Set(closed?.map(({ day }) => day));
  const days = Array.from({ length: 15 }, (_, days) => site.today({ days })).filter(
    (day) => !closedDays.has(day),
  );
  const deliveries = await Promise.all(
    days
      .slice(1)
      .filter((day) => deliveryDays.includes(weekdayOf(day)))
      .map(async (day) => {
        const left = await Promise.all(vans.map((by) => site.data.referrals.left({ by, day })));
        return { day, left: left.reduce((sum, places) => sum + places, 0) };
      }),
  );
  return { collections: days.filter((day) => openDays.includes(weekdayOf(day))), deliveries };
}

/** The second van only goes out when the first one is full. */
export async function withVan<T>(save: (van: Van) => Promise<T>) {
  try {
    return await save("Van 1");
  } catch (error) {
    if (refused(error, "full")) return save("Van 2");
    throw error;
  }
}

/** Saves what a partner sends. It returns what is wrong, or nothing. */
export async function sendFamily(partnerId: string, sentBy: string, family: Family) {
  const { delivery, ages, ...rest } = family;
  const { collections, deliveries } = await findDays();
  const offered = delivery ? deliveries.map(({ day }) => day) : collections;
  if (!offered.includes(family.day)) return "We can't do that day. Please choose another one.";

  const save = (by: Van | typeof collects) =>
    site.system.data.referrals.create({
      ...rest,
      children: ages.map((age) => ({ age })),
      by,
      partnerId,
      sentBy,
      // It waits until the checks are done, so that a failure halfway can't plan it unchecked.
      status: waiting,
    });
  try {
    const { id } = await (delivery ? withVan(save) : save(collects));
    await checkVisits(id, family);
  } catch (error) {
    if (refused(error, "full")) return "The vans are full on that day. Please choose another one.";
    if (refused(error, "duplicate"))
      return "You have already sent this family for that day. It is in your list.";
    throw error;
  }
}

/** Plans the parcel, or asks staff for a yes. The partner doesn't read why: others may have sent the family too. */
async function checkVisits(id: string, { phone, day }: Pick<Family, "phone" | "day">) {
  const status = { in: [waiting, "To pack", "Packed", "Handed over"] } as const;
  const [visits, sameDay] = await Promise.all([
    site.system.data.referrals.count({
      where: { phone, status, day: { gte: halfYearBefore(day) } },
    }),
    site.system.data.referrals.count({ where: { phone, status, day } }),
  ]);
  const check = [
    visits > visitsPerHalfYear && `This is visit ${visits} in half a year.`,
    sameDay > 1 && "Another partner has sent this family for the same day.",
  ]
    .filter((reason) => reason !== false)
    .join(" ");
  if (!check) {
    await site.system.data.referrals.update(id, { status: "To pack" });
    return;
  }
  await site.system.data.referrals.update(id, { check });
  await site.system.email.send({
    to: "staff",
    subject: "A family needs your yes",
    text: `${check}\n\nIt waits for you on the first page of Studio. Choose "Yes, plan it" or "Cancel this parcel".`,
    once: `check:${id}`,
  });
}

export async function listSent(partnerId: string) {
  const sent = await site.system.data.referrals.all({
    where: { partnerId },
    orderBy: { day: "desc" },
    withPrivate: true,
  });
  return sent.map(({ id, name, day, by, status, answer }) => ({
    id,
    name,
    day,
    delivery: by !== collects,
    status,
    answer,
  }));
}

export async function forgetFamilies() {
  const old = site.system.data.referrals.all({
    where: { day: { lt: site.today({ days: -keepFamilyDays }) } },
  });
  for await (const { id } of old) await site.system.data.referrals.delete(id, { forever: true });
}
