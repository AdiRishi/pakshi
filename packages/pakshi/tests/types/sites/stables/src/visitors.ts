import { notFound, redirect } from "@tanstack/react-router";
import { createServerFn } from "@tanstack/react-start";
import { money, refused } from "pakshi";
import { z } from "zod";

import { site } from "./site";

const minute = 60 * 1000;
const Link = z.object({ token: z.string() });

export const bookLesson = createServerFn({ method: "POST" })
  .validator(
    z.object({
      teacherId: z.string(),
      day: z.iso.date(),
      time: z.iso.time({ precision: -1 }),
      name: z.string().min(1),
      email: z.email(),
    }),
  )
  .handler(async ({ data: { day, time, ...rider } }) => {
    const starts = site.at(day, time);
    const ends = new Date(starts.getTime() + 45 * minute);
    if (starts <= site.now() || time < "09:00" || ends > site.at(day, "18:00"))
      return "We teach from 9 to 18.";
    try {
      const { url } = await site.payments.start({
        title: `Riding lesson, ${day} at ${time}`,
        amount: money(38, "GBP"),
        creates: { lessons: { ...rider, starts, ends } },
        buyer: { name: rider.name, email: rider.email },
        returnTo: "/thank-you",
      });
      throw redirect({ href: url });
    } catch (error) {
      if (refused(error, "full")) return "That time is taken. Try another teacher or time.";
      throw error;
    }
  });

export const cancelLesson = createServerFn({ method: "POST" })
  .validator(Link)
  .handler(async ({ data }) => {
    const lesson = await site.data.lessons.get({ link: data.token });
    if (!lesson) throw notFound();
    if (lesson.starts.getTime() - site.now().getTime() > 24 * 60 * minute)
      await site.system.payments.refund({ lessons: lesson.id });
    else await site.system.data.lessons.delete(lesson.id);
    return "Your lesson is cancelled.";
  });

/** What the owner of a horse sees, without an account. */
export const openHorse = createServerFn()
  .validator(Link)
  .handler(async ({ data }) => {
    const horse = await site.data.horses.get({ link: data.token });
    if (!horse) throw notFound();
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
  });

const prices = { month: money(6, "GBP"), year: money(60, "GBP") };

/** Also how a member changes from the month to the year. */
export const joinClub = createServerFn({ method: "POST" })
  .validator(z.object({ every: z.enum(["month", "year"]) }))
  .handler(async ({ data: { every } }) => {
    await site.accounts.require();
    const { url } = await site.payments.start({
      title: "Hafod Club",
      amount: prices[every],
      every,
      opens: { films: "all" },
      returnTo: "/films",
    });
    throw redirect({ href: url });
  });
