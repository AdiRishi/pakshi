import { notFound } from "@tanstack/react-router";
import { action, field, money, query } from "pakshi";

import { site } from "./site";

export const book = action({
  input: {
    eveningId: field.text(),
    email: field.text({ format: "email" }),
    people: field.number({ min: 1, max: 6 }),
  },
  refusals: { full: "There aren't that many seats left." },
  run: async ({ input }) => {
    const evening = await site.data.evenings.get({ id: input.eveningId });
    if (!evening || evening.starts < site.now()) return notFound();
    return site.payments.start({
      title: `${evening.film}, ${input.people} seats`,
      amount: money.times(evening.price, input.people),
      creates: { bookings: input },
      buyer: { email: input.email },
      returnTo: "/booked",
    });
  },
});

export const openBooking = query({
  input: { token: field.text() },
  run: async ({ input }) => {
    const booking = await site.data.bookings.get({ link: input.token });
    const evening =
      booking &&
      (await site.system.data.evenings.get({ id: booking.eveningId }, { withPrivate: true }));
    if (!evening) return notFound();
    const { film, starts, callUrl } = evening;
    return { film, starts, callUrl, people: booking.people };
  },
});

export const joinClub = action({
  signedIn: true,
  input: {
    plan: field.select({ options: ["friend", "patron"] }),
    every: field.select({ options: ["month", "year"] }),
  },
  refusals: { no_price: "Nobody can join yet. Please come back in a few days." },
  run: async ({ input: { plan, every }, refuse }) => {
    const prices = await site.data.plans.get();
    const amount = {
      friend: { month: prices.friendMonth, year: prices.friendYear },
      patron: { month: prices.patronMonth, year: prices.patronYear },
    }[plan][every];
    if (!amount) return refuse("no_price");
    return site.payments.start({
      title: plan === "friend" ? "Friend of the club" : "Patron",
      amount,
      every,
      opens: plan === "friend" ? { articles: "all" } : { articles: "all", talks: "all" },
      returnTo: "/articles",
    });
  },
});

export const search = action({
  input: { question: field.text({ maxLength: 200 }) },
  refresh: false,
  run: async ({ input }) => {
    const found = await site.search.find(input.question);
    return found.map(({ collection, entry, passage }) => ({
      title: entry.title,
      url: passage.at === null ? entry.url : `${entry.url}?t=${Math.floor(passage.at)}`,
      words: passage.text ?? (collection === "talks" ? "For patrons" : "For friends of the club"),
    }));
  },
});
