import { attendance, markAttendance, today } from "@example/booking";
import { field } from "pakshi";

import { site } from "../site";
import { meetingOn } from "../timetable";
import type { arrived } from "./concerts";
import type { answer } from "./homework";
import type { months, quietStudents } from "./reports";
import type { cancel, repeat } from "./timetable";

const { bookings, classes, daysOff, freePlaces } = site.system.data;

async function paymentFor(paymentId: string) {
  const payment = await site.system.payments.get(paymentId);
  if (!payment) return;
  if (payment.status === "refunded") return { payment: "Refunded" } as const;
  if (payment.status !== "paid") return;
  const { currency, minorUnits } = payment.amount;
  if (minorUnits === 0 && (await freePlaces.count({ where: { paymentId } })))
    return { payment: "Member" } as const;
  return {
    payment: "Paid" as const,
    paidMinorUnits: minorUnits - (payment.refunded?.minorUnits ?? 0),
    currency,
  };
}

const register = site.report("today", {
  label: "Today's register",
  needs: "register.read",
  help: "Group classes in Chennai, including classes without bookings.",
  columns: {
    class: field.text({ label: "Class ID" }),
    title: field.text({ label: "Class" }),
    starts: field.datetime(),
    minutes: field.number(),
    places: field.number(),
    calledOff: field.boolean(),
    booking: field.text({ optional: true }),
    student: field.text({ optional: true }),
    bookedBy: field.text({ optional: true }),
    timeZone: field.text({ optional: true }),
    present: field.boolean(),
    payment: field.select({ options: ["Paid", "Member", "Refunded"], optional: true }),
    paidMinorUnits: field.number({ optional: true, label: "Paid in minor units" }),
    currency: field.text({ optional: true }),
  },
  async rows({ staff }) {
    const day = site.today();
    const where = { starts: today(site) };
    const [timetable, off, places] = await Promise.all([
      classes.all(),
      daysOff.all({ where }),
      bookings.all({ where, include: { account: true }, orderBy: { who: "asc" } }),
    ]);
    const byClass = Map.groupBy(places, (place) => place.classId);
    const rows = [];
    for (const weekly of timetable) {
      const { id, title, minutes } = weekly;
      const session = (starts: Date) => ({
        class: id,
        title,
        starts,
        minutes,
        places: weekly.places,
        calledOff: off.some((dayOff) => dayOff.classId === id && +dayOff.starts === +starts),
      });
      const students = byClass.get(id) ?? [];
      const meeting = meetingOn(weekly, day);
      if (meeting && !students.some(({ starts }) => +starts === +meeting.starts)) {
        const { starts, ends } = meeting;
        const empty = session(starts);
        if (empty.calledOff || (await site.system.data.lessons.left({ starts, ends })))
          rows.push(empty);
      }
      for (const { id: booking, starts, who, account, timeZone, present, paymentId } of students) {
        rows.push({
          ...session(starts),
          booking,
          student: who,
          bookedBy: account?.name === who ? null : account?.name,
          timeZone,
          present,
          ...(staff.can("register.payments") && paymentId && (await paymentFor(paymentId))),
        });
      }
    }
    return rows.toSorted((a, b) => +a.starts - +b.starts);
  },
});

const mark = site.action("bookings", "attendance", {
  ...attendance,
  confirm: "The student sees this in their room.",
  async run(call) {
    const { classId, starts } = call.record;
    if (await daysOff.get({ classId, starts }))
      return call.refuse("This class has been called off.");
    return markAttendance(site, bookings, call);
  },
});

declare module "pakshi" {
  interface Register {
    actions: typeof mark | typeof arrived | typeof answer | typeof cancel | typeof repeat;
    reports: typeof register | typeof months | typeof quietStudents;
  }
}
