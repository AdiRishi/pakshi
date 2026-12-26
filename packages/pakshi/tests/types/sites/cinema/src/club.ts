import { notFound, redirect } from "@tanstack/react-router";
import { createServerFn } from "@tanstack/react-start";
import { money, refused } from "pakshi";
import { z } from "zod";

import { site } from "./site";

export const book = createServerFn({ method: "POST" })
  .validator(
    z.object({ eveningId: z.string(), email: z.email(), people: z.number().int().min(1).max(6) }),
  )
  .handler(async ({ data }) => {
    const evening = await site.data.evenings.get({ id: data.eveningId });
    if (!evening || evening.starts < site.now()) throw notFound();
    let url;
    try {
      ({ url } = await site.payments.start({
        title: `${evening.film}, ${data.people} seats`,
        amount: money.times(evening.price, data.people),
        creates: { bookings: data },
        buyer: { email: data.email },
        returnTo: "/booked",
      }));
    } catch (error) {
      if (refused(error, "full")) return "There aren't that many seats left.";
      throw error;
    }
    throw redirect({ href: url });
  });

export const openBooking = createServerFn()
  .validator(z.object({ token: z.string() }))
  .handler(async ({ data }) => {
    const booking = await site.data.bookings.get({ link: data.token });
    const evening =
      booking &&
      (await site.system.data.evenings.get({ id: booking.eveningId }, { withPrivate: true }));
    if (!evening) throw notFound();
    const { film, starts, callUrl } = evening;
    return { film, starts, callUrl, people: booking.people };
  });

export const joinClub = createServerFn({ method: "POST" })
  .validator(z.object({ plan: z.enum(["friend", "patron"]), every: z.enum(["month", "year"]) }))
  .handler(async ({ data: { plan, every } }) => {
    await site.accounts.require();
    const prices = await site.data.plans.get();
    const amount = {
      friend: { month: prices.friendMonth, year: prices.friendYear },
      patron: { month: prices.patronMonth, year: prices.patronYear },
    }[plan][every];
    if (!amount) throw new Error("Nobody has published the prices yet.");
    const { url } = await site.payments.start({
      title: plan === "friend" ? "Friend of the club" : "Patron",
      amount,
      every,
      opens: plan === "friend" ? { articles: "all" } : { articles: "all", talks: "all" },
      returnTo: "/articles",
    });
    throw redirect({ href: url });
  });

export const search = createServerFn({ method: "POST" })
  .validator(z.object({ question: z.string().trim().min(1).max(200) }))
  .handler(async ({ data }) => {
    const found = await site.search.find(data.question);
    return found.map(({ collection, entry, passage }) => ({
      title: entry.title,
      url: passage.at === null ? entry.url : `${entry.url}?t=${Math.floor(passage.at)}`,
      words: passage.text ?? (collection === "talks" ? "For patrons" : "For friends of the club"),
    }));
  });
