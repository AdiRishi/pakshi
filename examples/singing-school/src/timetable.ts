import { money, type RecordOf, refused } from "pakshi";

import { type Buyer, settleCurrency, type Pays } from "./buyers";
import { isMemberAt, readMembership, type Membership } from "./membership";
import { site } from "./site";
import { hoursAfter, momentIn, monthOf, weekdayOf } from "./when";

const DAYS_AHEAD = 28;
const LESSON_HOURS = 0.75;
const HOURS_TO_CANCEL = 24;

interface Period {
  starts: Date;
  ends: Date;
}

const overlap = (one: Period, two: Period) => one.starts < two.ends && two.starts < one.ends;

function bookingWindow() {
  const now = site.now();
  const today = now.toTemporalInstant().toZonedDateTimeISO(site.timeZone).toPlainDate();
  const days = Array.from({ length: DAYS_AHEAD }, (_, days) => today.add({ days }).toString());
  const from = site.dayRange(today.toString()).gte;
  const until = site.dayRange(today.add({ days: DAYS_AHEAD }).toString()).gte;
  // The link goes out an hour before the start.
  return { days, from, until, soonest: hoursAfter(now, 1) };
}

type WeeklyClass = RecordOf<typeof site.data.classes>;

function meetingAt(weekly: WeeklyClass, starts: Date) {
  return { weekly, starts, ends: hoursAfter(starts, weekly.minutes / 60) };
}

export function meetingOn(weekly: WeeklyClass, day: string) {
  if (
    weekdayOf(day) !== weekly.weekday ||
    day < weekly.firstDay ||
    (weekly.lastDay && day > weekly.lastDay)
  )
    return;
  return meetingAt(weekly, site.at(day, weekly.time));
}

type DayOff = RecordOf<typeof site.system.data.daysOff>;

export const calledOff = (daysOff: readonly DayOff[], classId: string, starts: Date) =>
  daysOff.some((off) => off.classId === classId && +off.starts === +starts);

/** Every meeting of the weekly classes in the next four weeks, soonest first. */
async function readTimetable(
  { days, from, until }: ReturnType<typeof bookingWindow>,
  currency: Pays = "INR",
) {
  const [classes, daysOff] = await Promise.all([
    site.data.classes.all({ currency }),
    site.system.data.daysOff.all({ where: { starts: { gte: from, lt: until } } }),
  ]);
  const meetings = classes
    .flatMap((weekly) => days.map((day) => meetingOn(weekly, day)))
    .filter((meeting) => meeting !== undefined)
    .filter(({ weekly, starts }) => !calledOff(daysOff, weekly.id, starts))
    .toSorted((one, two) => +one.starts - +two.starts);
  return { meetings, classes, daysOff };
}

const keepFree = async <P extends Period>(periods: P[]) => {
  const left = await Promise.all(
    periods.map(({ starts, ends }) => site.data.lessons.left({ starts, ends })),
  );
  return periods.filter((_, index) => left[index]);
};

/** A class still occupies its whole time after bookings close. */
export async function listOpenMeetings(currency?: Pays) {
  const window = bookingWindow();
  const { meetings } = await readTimetable(window, currency);
  return keepFree(meetings.filter(({ starts }) => starts > window.soonest));
}

/** The free 45 minutes in the hours that Asha has opened, around her classes. */
export async function listFreeTimes() {
  const window = bookingWindow();
  const [{ meetings, classes, daysOff }, bookings, windows] = await Promise.all([
    readTimetable(window),
    site.system.data.bookings.all({
      where: { starts: { gte: window.from, lt: window.until } },
      select: { classId: true, starts: true },
    }),
    site.system.data.openHours.all({
      where: {
        ends: { gt: window.soonest },
        starts: { lt: window.until },
      },
      orderBy: { starts: "asc" },
    }),
  ]);
  // A booking keeps its original start when a class moves. Its duration comes from the class.
  const byId = new Map(classes.map((weekly) => [weekly.id, weekly]));
  for (const { classId, starts } of bookings) {
    const weekly = byId.get(classId);
    if (weekly && !calledOff(daysOff, classId, starts)) meetings.push(meetingAt(weekly, starts));
  }
  const times = windows.flatMap(({ starts, ends }) => {
    const fitting = Math.floor((+ends - +starts) / (+hoursAfter(starts, LESSON_HOURS) - +starts));
    return Array.from({ length: fitting }, (_, index) => ({
      starts: hoursAfter(starts, index * LESSON_HOURS),
      ends: hoursAfter(starts, (index + 1) * LESSON_HOURS),
    }));
  });
  return keepFree(
    times.filter(
      (time) =>
        time.starts > window.soonest &&
        time.starts < window.until &&
        !meetings.some((meeting) => overlap(meeting, time)),
    ),
  );
}

/** How many of the two free classes in that month the visitor still has. */
export async function countFreePlaces(accountId: string, membership: Membership, starts: Date) {
  if (!isMemberAt(membership, starts)) return 0;
  return site.data.freePlaces.left({ accountId, month: monthOf(starts) });
}

interface Visit {
  starts: Date;
  who: string;
  timeZone: string;
}

/** A place in a class, paid or free. `null` if nobody can book this meeting any more. */
export async function bookPlace(buyer: Buyer, { classId, ...visit }: Visit & { classId: string }) {
  const paysIn = await settleCurrency(buyer);
  const { starts, timeZone } = visit;
  const meeting = (await listOpenMeetings(paysIn)).find(
    ({ weekly, starts: at }) => weekly.id === classId && +at === +starts,
  );
  if (!meeting) return null;

  const { weekly } = meeting;
  // The payment outlives a deleted account, so only the booking says who sings.
  const sale = {
    title: `${weekly.title}, ${momentIn(timeZone, starts)}`,
    returnTo: "/you",
  } as const;
  const booking = { classId, ...visit };
  if (isMemberAt(await readMembership(), starts)) {
    try {
      return await site.payments.start({
        ...sale,
        amount: money.zero(paysIn),
        creates: { bookings: booking, freePlaces: { month: monthOf(starts) } },
      });
    } catch (error) {
      const bothUsed = refused(error, "full") && error.collection === "freePlaces";
      if (!bothUsed) throw error;
    }
  }
  return site.payments.start({
    ...sale,
    price: { classes: classId },
    currency: paysIn,
    creates: { bookings: booking },
  });
}

/** A lesson alone. `null` if somebody else has this time. */
export async function bookLesson(buyer: Buyer, visit: Visit) {
  const paysIn = await settleCurrency(buyer);
  const time = (await listFreeTimes()).find(({ starts }) => +starts === +visit.starts);
  if (!time) return null;
  return site.payments.start({
    title: `A lesson alone, ${momentIn(visit.timeZone, visit.starts)}`,
    price: { teaching: true, field: "lesson" },
    currency: paysIn,
    creates: { lessons: { ...visit, ends: time.ends } },
    returnTo: "/you",
  });
}

export const noPayment =
  "No payment is linked to this booking. If you paid separately, please contact Asha.";

type BookedVisit = Pick<RecordOf<typeof site.data.bookings>, "starts" | "paymentId">;

export function cancellationFor({ starts, paymentId }: BookedVisit, now: Date) {
  if (!paymentId) return { message: noPayment };
  if (hoursAfter(now, HOURS_TO_CANCEL) > starts)
    return { message: "It is less than 24 hours before, so nothing comes back." };
  return {
    refund: paymentId,
    message: "You get back what you paid with, the money or your free class.",
  };
}

async function cancel(visit: BookedVisit | null, onlyRemove: () => Promise<void>) {
  const now = site.now();
  if (!visit || visit.starts <= now) return "This one has started or is cancelled already.";
  const { refund, message } = cancellationFor(visit, now);
  if (refund) await site.payments.refund(refund);
  else await onlyRemove();
  return `Cancelled. ${message}`;
}

export async function cancelPlace(id: string) {
  const place = await site.data.bookings.get({ id });
  if (
    place &&
    (await site.system.data.daysOff.get({ classId: place.classId, starts: place.starts }))
  )
    return "This class has already been called off.";
  return cancel(place, () => site.data.bookings.delete(id));
}

export const cancelLesson = async (id: string) =>
  cancel(await site.data.lessons.get({ id }), () => site.data.lessons.delete(id));
