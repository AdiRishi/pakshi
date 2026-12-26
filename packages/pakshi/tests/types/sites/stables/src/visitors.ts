import { notFound } from "@tanstack/react-router";
import { action, field, money, query } from "pakshi";

import { site } from "./site";

const minute = 60 * 1000;
const link = { token: field.text() };

export const bookLesson = action({
  input: {
    teacherId: field.text(),
    day: field.date(),
    time: field.time(),
    name: field.text(),
    email: field.text({ format: "email" }),
  },
  refusals: {
    closed: "We teach from 9 to 18.",
    full: "That time is taken. Try another teacher or time.",
  },
  run: async ({ input: { day, time, ...rider }, refuse }) => {
    const starts = site.at(day, time);
    const ends = new Date(starts.getTime() + 45 * minute);
    if (starts <= site.now() || time < "09:00" || ends > site.at(day, "18:00"))
      return refuse("closed");
    return site.payments.start({
      title: `Riding lesson, ${day} at ${time}`,
      amount: money(38, "GBP"),
      creates: { lessons: { ...rider, starts, ends } },
      buyer: { name: rider.name, email: rider.email },
      returnTo: "/thank-you",
    });
  },
});

export const cancelLesson = action({
  input: link,
  run: async ({ input }) => {
    const lesson = await site.data.lessons.get({ link: input.token });
    if (!lesson) return notFound();
    if (lesson.starts.getTime() - site.now().getTime() > 24 * 60 * minute)
      await site.system.payments.refund({ lessons: lesson.id });
    else await site.system.data.lessons.delete(lesson.id);
  },
});

/** What the owner of a horse sees, without an account. */
export const openHorse = query({
  input: link,
  run: async ({ input }) => {
    const horse = await site.data.horses.get({ link: input.token });
    if (!horse) return notFound();
    const paid = await site.system.payments.list({ horses: horse.id });
    const open = await site.system.payments.bills({ horses: horse.id });
    return {
      name: horse.name,
      paid: paid.map(({ title, amount, refunded, status, paidAt }) => ({
        title,
        amount: amount.text,
        refunded: refunded?.text,
        status,
        paidAt,
      })),
      open: open.map(({ title, amount, url }) => ({ title, amount: amount.text, url })),
    };
  },
});

const prices = { month: money(6, "GBP"), year: money(60, "GBP") };

/** Also how a member changes from the month to the year. */
export const joinClub = action({
  signedIn: true,
  input: { every: field.select({ options: ["month", "year"] }) },
  run: ({ input: { every } }) =>
    site.payments.start({
      title: "Hafod Club",
      amount: prices[every],
      every,
      opens: { films: "all" },
      returnTo: "/films",
    }),
});
