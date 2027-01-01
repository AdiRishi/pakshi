import { notFound } from "@tanstack/react-router";
import { action, field, money, query } from "pakshi";

import { priceOf } from "./prices";
import { site } from "./site";

export const bookStay = action({
  input: {
    dormId: field.text(),
    arrives: field.date(),
    leaves: field.date(),
    people: field.number({ min: 1 }),
    name: field.text(),
    email: field.text({ format: "email" }),
  },
  refusals: {
    days: "Look at the days again.",
    no_price: "We have no price for those nights yet.",
    full: "Not enough beds are free on those nights.",
  },
  run: async ({ input, refuse }) => {
    if (input.arrives <= site.today()) return refuse("days", { arrives: "Choose a later day." });
    if (input.leaves <= input.arrives) return refuse("days", { leaves: "Leave after you arrive." });
    const total = await priceOf(site.data.seasons, input);
    if (!total) return refuse("no_price");
    const deposit = money.times(total, "0.25");
    return site.payments.start({
      title: `Deposit, ${input.arrives} to ${input.leaves}`,
      amount: deposit,
      creates: { stays: { ...input, total, owed: money.subtract(total, deposit) } },
      buyer: { name: input.name, email: input.email },
      returnTo: "/booked",
    });
  },
});

const link = { token: field.text() };

export const openStay = query({
  input: link,
  run: async ({ input }) => {
    const stay = await site.system.data.stays.get(
      { link: input.token },
      { include: { dorm: true } },
    );
    if (!stay) return notFound();
    const { name, people, arrives, leaves, owed, dorm } = stay;
    return {
      name,
      people,
      arrives,
      leaves,
      owed: owed.text,
      dorm: dorm?.name,
      refundable: arrives > site.today({ days: 14 }),
    };
  },
});

export const cancelStay = action({
  input: link,
  run: async ({ input }) => {
    const stay = await site.data.stays.get({ link: input.token });
    if (!stay) return notFound();
    if (stay.arrives > site.today({ days: 14 }))
      await site.system.payments.refund({ stays: stay.id });
    else await site.system.data.stays.delete(stay.id); // keeps the money
  },
});

export const rentLocker = action({
  input: { name: field.text() },
  refusals: { full: "All ten are taken." },
  run: ({ input }) =>
    site.payments.start({
      title: "Gear locker",
      amount: money(8, "GBP"),
      every: "month",
      creates: { lockers: input },
      returnTo: "/locker",
    }),
});
