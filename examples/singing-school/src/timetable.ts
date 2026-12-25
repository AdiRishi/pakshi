import { money, refused } from "pakshi";

import { inCurrency, priceOf, requireBuyer, sell } from "./buyers";
import { isMemberAt, readMembership, type Membership } from "./membership";
import { site } from "./site";
import { hoursAfter, momentIn, monthOf } from "./when";

const DAYS_AHEAD = 28;
const LESSON_HOURS = 0.75;
const HOURS_TO_CANCEL = 24;

const weekdays = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
export const weekdayOf = (day: string) => weekdays[new Date(day).getUTCDay()];

interface Period {
  starts: Date;
  ends: Date;
}

const overlap = (one: Period, two: Period) => one.starts < two.ends && two.starts < one.ends;

/** An hour before, the link goes out, so nobody can book after that. */
const soonest = () => hoursAfter(site.now(), 1);

/** Every meeting of the weekly classes in the next four weeks, soonest first. */
async function listMeetings() {
  const [{ items: classes }, { items: daysOff }] = await Promise.all([
    site.data.classes.list({ limit: 100 }),
    site.data.daysOff.list({ where: { starts: { gt: site.now() } }, limit: 100 }),
  ]);
  const days = Array.from({ length: DAYS_AHEAD }, (_, ahead) => site.today({ days: ahead }));
  return classes
    .flatMap((weekly) =>
      days
        .filter(
          (day) =>
            weekdayOf(day) === weekly.weekday &&
            day >= weekly.firstDay &&
            (!weekly.lastDay || day <= weekly.lastDay),
        )
        .map((day) => {
          const starts = site.at(day, weekly.time);
          return { weekly, starts, ends: hoursAfter(starts, weekly.minutes / 60) };
        }),
    )
    .filter(
      ({ weekly, starts }) =>
        starts > soonest() &&
        !daysOff.some((off) => off.classId === weekly.id && +off.starts === +starts),
    )
    .toSorted((one, two) => +one.starts - +two.starts);
}

const keepFree = async <P extends Period>(periods: P[]) => {
  const left = await Promise.all(
    periods.map(({ starts, ends }) => site.data.lessons.left({ starts, ends })),
  );
  return periods.filter((_, index) => left[index]);
};

/** The meetings that people can book. One that a lesson alone has taken isn't among them. */
export const listOpenMeetings = async () => keepFree(await listMeetings());

/** The free 45 minutes in the hours that Asha has opened, around her classes. */
export async function listFreeTimes() {
  const [meetings, { items: windows }] = await Promise.all([
    listMeetings(),
    site.data.openHours.list({
      where: {
        ends: { gt: site.now() },
        starts: { lt: site.at(site.today({ days: DAYS_AHEAD }), "00:00") },
      },
      orderBy: { starts: "asc" },
      limit: 100,
    }),
  ]);
  const times = windows.flatMap(({ starts, ends }) => {
    const fitting = Math.floor((+ends - +starts) / (+hoursAfter(starts, LESSON_HOURS) - +starts));
    return Array.from({ length: fitting }, (_, index) => ({
      starts: hoursAfter(starts, index * LESSON_HOURS),
      ends: hoursAfter(starts, (index + 1) * LESSON_HOURS),
    }));
  });
  return keepFree(
    times.filter(
      (time) => time.starts > soonest() && !meetings.some((meeting) => overlap(meeting, time)),
    ),
  );
}

const memberMonth = (accountId: string, starts: Date) => `${accountId} ${monthOf(starts)}`;

/** How many of the two free classes in that month the visitor still has. */
export async function countFreePlaces(accountId: string, membership: Membership, starts: Date) {
  if (!isMemberAt(membership, starts)) return 0;
  return site.data.freePlaces.left({ memberMonth: memberMonth(accountId, starts) });
}

interface Visit {
  starts: Date;
  who: string;
  timeZone: string;
}

export async function bookPlace({ classId, ...visit }: Visit & { classId: string }) {
  const { id: accountId, paysIn } = await requireBuyer();
  const { starts, who, timeZone } = visit;
  const meeting = (await listOpenMeetings()).find(
    ({ weekly, starts: at }) => weekly.id === classId && +at === +starts,
  );
  if (!meeting) return { problem: "This class isn’t open any more. Choose another day." };

  const { weekly } = meeting;
  const sale = {
    title: `${weekly.title} for ${who}, ${momentIn(timeZone, starts)}`,
    returnTo: "/you",
  } as const;
  const booking = { classId, ...visit };
  return sell(
    async () => {
      if (isMemberAt(await readMembership(), starts)) {
        try {
          return await site.payments.start({
            ...sale,
            amount: money(0, paysIn),
            creates: {
              bookings: booking,
              freePlaces: { memberMonth: memberMonth(accountId, starts) },
            },
          });
        } catch (error) {
          const bothUsed = refused(error, "full") && error.collection === "freePlaces";
          if (!bothUsed) throw error;
        }
      }
      return site.payments.start({
        ...sale,
        amount: priceOf(paysIn, weekly),
        creates: { bookings: booking },
      });
    },
    {
      full: "The last place has just gone. Choose another day.",
      duplicate: `${who} has a place in this class already.`,
    },
  );
}

export async function bookLesson(visit: Visit) {
  const { paysIn } = await requireBuyer();
  const time = (await listFreeTimes()).find(({ starts }) => +starts === +visit.starts);
  if (!time) return { problem: "Somebody has just taken this time. Choose another one." };
  const { lessonInr, lessonGbp } = await site.data.teaching.get();
  return sell(
    () =>
      site.payments.start({
        title: `A lesson alone for ${visit.who}, ${momentIn(visit.timeZone, visit.starts)}`,
        amount: inCurrency(paysIn, { inr: lessonInr, gbp: lessonGbp }),
        creates: { lessons: { ...visit, ends: time.ends } },
        returnTo: "/you",
      }),
    { full: "Somebody has just taken this time. Choose another one." },
  );
}

export const canStillCancel = (starts: Date) => hoursAfter(site.now(), HOURS_TO_CANCEL) <= starts;

/**
 * At least 24 hours before, the money or the free place comes back, because the payment made both.
 * After that only the booking goes, so that somebody else can come.
 */
async function cancel(
  visit: { starts: Date; paymentId: string | null } | null,
  onlyRemove: () => Promise<void>,
) {
  if (!visit || visit.starts <= site.now()) return "This one has started or is cancelled already.";
  if (!canStillCancel(visit.starts) || !visit.paymentId) {
    await onlyRemove();
    return "Cancelled. It was less than 24 hours before, so nothing comes back.";
  }
  await site.payments.refund(visit.paymentId);
  return "Cancelled. What you paid with is on its way back to you.";
}

export const cancelPlace = async (id: string) =>
  cancel(await site.data.bookings.mine.get(id), () => site.data.bookings.mine.delete(id));

export const cancelLesson = async (id: string) =>
  cancel(await site.data.lessons.mine.get(id), () => site.data.lessons.mine.delete(id));
