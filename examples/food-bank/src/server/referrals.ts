import { type RecordOf, refused } from "pakshi";

import { halfYearBefore, weekdayOf } from "../calendar";
import { collects, keepFamilyDays, visitsPerHalfYear, waiting, vans, type Van } from "../rules";
import { site } from "../site";

export function openingDays({ openDays, closed }: RecordOf<typeof site.data.info>) {
  const today = site.today();
  const start = Temporal.PlainDate.from(today);
  const closedDays = new Set(closed.map(({ day }) => day));
  const days = Array.from({ length: 15 }, (_, days) => start.add({ days }).toString()).filter(
    (day) => !closedDays.has(day),
  );
  return {
    today,
    collections: days.filter((day) => openDays.includes(weekdayOf(day))),
    days,
  };
}

/** The days that a partner can choose in the next two weeks. */
export async function findDays() {
  const info = await site.data.info.get();
  const { today, days, collections } = openingDays(info);
  const deliveries = await Promise.all(
    days
      .filter((day) => day > today && info.deliveryDays.includes(weekdayOf(day)))
      .map(async (day) => {
        const left = await Promise.all(vans.map((by) => site.data.referrals.left({ by, day })));
        return { day, left: left.reduce((sum, places) => sum + places, 0) };
      }),
  );
  return { collections, deliveries };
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

interface Family extends Pick<
  Parameters<typeof site.system.data.referrals.create>[0],
  | "name"
  | "phone"
  | "address"
  | "postcode"
  | "adults"
  | "cannotEat"
  | "noCooker"
  | "noFridge"
  | "note"
> {
  ages: readonly number[];
  how: "collect" | "delivery";
  day: string;
}

/** Saves what a partner sends. It refuses when the vans are full, and a family that they sent before. */
export async function sendFamily(
  partnerId: string,
  sentBy: string,
  { how, ages, ...family }: Family,
) {
  const save = (by: Van | typeof collects) =>
    site.system.data.referrals.create({
      ...family,
      children: ages.map((age) => ({ age })),
      by,
      partnerId,
      sentBy,
      // It waits until the checks are done, so that a failure halfway can't plan it unchecked.
      status: waiting,
    });
  const { id } = await (how === "delivery" ? withVan(save) : save(collects));
  await checkVisits(id, family);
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
    to: { staff: "referrals.edit" },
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
