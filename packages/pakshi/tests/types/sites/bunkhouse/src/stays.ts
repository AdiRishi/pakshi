import { notFound, redirect } from "@tanstack/react-router";
import { createServerFn } from "@tanstack/react-start";
import { money, refused } from "pakshi";
import { z } from "zod";

import { site } from "./site";

/** `null` if a night has no price yet. */
export async function priceOf({
  arrives,
  leaves,
  people,
}: {
  arrives: string;
  leaves: string;
  people: number;
}) {
  const { items: seasons } = await site.data.seasons.list({
    where: { starts: { lt: leaves } },
    orderBy: { starts: "desc" },
    limit: 100,
  });
  let total = money(0, "GBP");
  for (
    const day = new Date(arrives);
    day < new Date(leaves);
    day.setUTCDate(day.getUTCDate() + 1)
  ) {
    const season = seasons.find(({ starts }) => starts <= day.toISOString().slice(0, 10));
    if (!season) return null;
    total = money.add(total, money.times(season.nightly, people));
  }
  return total;
}

const Stay = z
  .object({
    dormId: z.string(),
    arrives: z.iso.date(),
    leaves: z.iso.date(),
    people: z.number().int().min(1),
    name: z.string().min(1),
    email: z.email(),
  })
  .refine(({ arrives, leaves }) => arrives < leaves, "Leave after you arrive.");

export const bookStay = createServerFn({ method: "POST" })
  .validator(Stay)
  .handler(async ({ data }) => {
    if (data.arrives <= site.today()) return "Choose a later day.";
    const total = await priceOf(data);
    if (!total) return "We have no price for those nights yet.";
    const deposit = money.times(total, 0.25);
    try {
      const { url } = await site.payments.start({
        title: `Deposit, ${data.arrives} to ${data.leaves}`,
        amount: deposit,
        creates: { stays: { ...data, total, owed: money.subtract(total, deposit) } },
        buyer: { name: data.name, email: data.email },
        returnTo: "/booked",
      });
      throw redirect({ href: url });
    } catch (error) {
      if (refused(error, "full")) return "Not enough beds are free on those nights.";
      throw error;
    }
  });

const Link = z.object({ token: z.string() });

export const openStay = createServerFn()
  .validator(Link)
  .handler(async ({ data }) => {
    const stay = await site.system.data.stays.get(
      { link: data.token },
      { include: { dorm: true } },
    );
    if (!stay) throw notFound();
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
  });

export const cancelStay = createServerFn({ method: "POST" })
  .validator(Link)
  .handler(async ({ data }) => {
    const stay = await site.data.stays.get({ link: data.token });
    if (!stay) throw notFound();
    if (stay.arrives > site.today({ days: 14 }))
      await site.system.payments.refund({ stays: stay.id });
    else await site.system.data.stays.delete(stay.id); // keeps the money
    return "Your stay is cancelled.";
  });

export const rentLocker = createServerFn({ method: "POST" })
  .validator(z.object({ name: z.string().min(1) }))
  .handler(async ({ data }) => {
    try {
      const { url } = await site.payments.start({
        title: "Gear locker",
        amount: money(8, "GBP"),
        every: "month",
        creates: { lockers: data },
        returnTo: "/locker",
      });
      throw redirect({ href: url });
    } catch (error) {
      if (refused(error, "full")) return "All ten are taken.";
      throw error;
    }
  });
