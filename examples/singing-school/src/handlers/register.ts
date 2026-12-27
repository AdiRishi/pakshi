import { attendance, markAttendance, today } from "@example/booking";
import { field } from "pakshi";

import { site } from "../site";
import { meetingOn } from "../timetable";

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

site.report("today", {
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
    const rows = [];
    for (const weekly of timetable) {
      const meeting = meetingOn(weekly, day);
      if (!meeting) continue;
      const { id, title, minutes } = weekly;
      const { starts, ends } = meeting;
      const matches = (place: { classId: string; starts: Date }) =>
        place.classId === id && +place.starts === +starts;
      const calledOff = off.some(matches);
      const session = { class: id, title, starts, minutes, places: weekly.places, calledOff };
      const students = places.filter(matches);
      if (!students.length) {
        if (calledOff || (await site.system.data.lessons.left({ starts, ends })))
          rows.push(session);
        continue;
      }
      for (const { id: booking, who, account, timeZone, present, paymentId } of students) {
        rows.push({
          ...session,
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

site.action("bookings", "attendance", {
  ...attendance,
  confirm: "The student sees this in their room.",
  async run(call) {
    const { classId, starts } = call.record;
    const weekly = await classes.get({ id: classId });
    const meeting = weekly && meetingOn(weekly, site.today());
    if (!meeting || +meeting.starts !== +starts)
      return call.refuse("Choose a class on today's register.");
    if (await daysOff.get({ classId, starts }))
      return call.refuse("This class has been called off.");
    return markAttendance(site, bookings, call);
  },
});
