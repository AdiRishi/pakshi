import { field, type Person, type RecordOf } from "pakshi";

import { site } from "../site";
import { CHENNAI, hoursAfter, momentIn, timeIn, weekdayOf } from "../when";

/** The visit and its link, or `null` if it was cancelled. */
async function readVisit(kind: "class" | "lesson", id: string) {
  if (kind === "lesson") {
    const lesson = await site.system.data.lessons.get({ id }, { include: { account: true } });
    const { callLink } = await site.system.data.teaching.get({ withPrivate: true });
    return lesson && { ...lesson, what: "Your lesson", callLink };
  }
  const booking = await site.system.data.bookings.get({ id }, { include: { account: true } });
  const weekly =
    booking && (await site.system.data.classes.get({ id: booking.classId }, { withPrivate: true }));
  return weekly && { ...booking, what: weekly.title, callLink: weekly.callLink };
}

/** A visit never changes its time, so a run for each one can wait for it. */
export const sendCallLinks = site.workflow("call-links", {
  input: {
    kind: field.select({ options: ["class", "lesson"] }),
    visitId: field.text(),
    starts: field.datetime(),
  },
  async run({ input: { kind, visitId, starts }, step }) {
    for (const hours of [24, 1]) {
      await step.sleep(`until ${hours} hours before`, hoursAfter(starts, -hours));
      await step.do(`send the link ${hours} hours before`, async () => {
        const visit = await readVisit(kind, visitId);
        const to = visit?.account?.email;
        if (!to) return;
        const { what, callLink, timeZone } = visit;
        await site.system.email.send({
          to,
          subject:
            hours === 1
              ? `${what} starts at ${timeIn(timeZone, starts)}`
              : `${what}: ${momentIn(timeZone, starts)}`,
          text: `${callLink ? `Here is the link for the call:\n\n${callLink}` : "I will send you the link for the call myself."}\n\n${hours === 1 ? "Warm up a little. I am putting the coffee on." : "I send it again an hour before, so you don’t have to search for it."}`,
          once: `link:${hours}:${visitId}`,
        });
      });
    }
  },
});

/** For somebody without an email address, such as a pupil whom you wrote down on the phone. */
const howToReach = (person: Pick<Person, "name" | "phone"> | null | undefined) =>
  [person?.name ?? "Somebody", person?.phone ?? "no phone number"].join(", ");

export function sendCancellation(
  { id, timeZone, starts }: RecordOf<typeof site.data.bookings>,
  to: string,
  message: string,
) {
  return site.system.email.send({
    to,
    subject: `No class on ${momentIn(timeZone, starts)}`,
    text: `${message} Choose another day here: ${site.url("/classes")}`,
    once: `off:${id}`,
  });
}

site.action("classes", "call-off", {
  label: "Call off one day",
  needs: "payments.refund",
  confirm: "Everybody who booked gets an email, and the money or the free place back.",
  input: {
    day: field.date({ label: "Which day?" }),
    why: field.text({ multiline: true, label: "What should I tell them?" }),
  },
  async run({ record: weekly, input: { day, why }, refuse }) {
    const classId = weekly.id;
    const close = (starts: Date) => site.system.data.daysOff.upsert({ classId, starts }, {});
    const scheduled = weekdayOf(day) === weekly.weekday ? site.at(day, weekly.time) : null;
    if (scheduled) await close(scheduled);

    const nextDay = Temporal.PlainDate.from(day).add({ days: 1 }).toString();
    const bookings = await site.system.data.bookings.all({
      where: { classId, starts: { gte: site.at(day, "00:00"), lt: site.at(nextDay, "00:00") } },
      include: { account: true },
    });
    if (!scheduled && !bookings.length)
      return refuse(
        `Nothing is called off. This class is on ${weekly.weekday}s, and that day is a ${weekdayOf(day)}.`,
      );
    const otherTimes = new Set(bookings.map(({ starts }) => +starts));
    if (scheduled) otherTimes.delete(+scheduled);
    for (const time of otherTimes) await close(new Date(time));

    let told = 0;
    const toCall: string[] = [];
    for (const booking of bookings) {
      const { account, paymentId } = booking;
      if (account?.email) {
        await sendCancellation(
          booking,
          account.email,
          `${why}\n\nYou get back what you paid with.`,
        );
        told += 1;
      } else toCall.push(howToReach(account));
      if (paymentId) await site.system.payments.refund(paymentId);
    }
    const others = toCall.length ? ` Tell these yourself: ${toCall.join("; ")}.` : "";
    return `Called off. ${told} ${told === 1 ? "person has" : "people have"} an email.${others}`;
  },
});

export const cancel = site.action("lessons", "cancel", {
  label: "Cancel and give the money back",
  needs: "payments.refund",
  input: { why: field.text({ multiline: true, label: "What should I tell them?" }) },
  async run({ record: { id, starts, timeZone, paymentId }, input: { why } }) {
    const lesson = await site.system.data.lessons.get({ id }, { include: { account: true } });
    const account = lesson?.account;
    if (account?.email)
      await site.system.email.send({
        to: account.email,
        subject: `No lesson on ${momentIn(timeZone, starts)}`,
        text: `${why}\n\nYour money is on its way back. Choose another time here: ${site.url("/lessons")}`,
        once: `off:${id}`,
      });
    if (paymentId) await site.system.payments.refund(paymentId);
    return account?.email
      ? "Cancelled. The time is free again."
      : `Cancelled. The time is free again. Tell them yourself: ${howToReach(account)}.`;
  },
});

export const repeat = site.action("openHours", "repeat", {
  label: "Repeat every week",
  needs: "openHours.edit",
  input: { weeks: field.number({ min: 1, max: 12, default: 4, label: "For how many weeks?" }) },
  async run({ record: { starts, ends }, input: { weeks } }) {
    const inWeeks = (at: Date, week: number) => hoursAfter(at, week * 7 * 24);
    await site.system.batch((data) => {
      for (let week = 1; week <= weeks; week += 1)
        data.openHours.create({ starts: inWeeks(starts, week), ends: inWeeks(ends, week) });
    });
    return `Open until ${momentIn(CHENNAI, inWeeks(ends, weeks))}.`;
  },
});
