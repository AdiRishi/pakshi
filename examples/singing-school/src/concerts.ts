import { notFound } from "@tanstack/react-router";
import { money } from "pakshi";

import { currencyOfVisitor } from "./buyers";
import { site } from "./site";
import { CHENNAI, momentIn } from "./when";

export async function nextConcert() {
  const { items } = await site.data.concerts.list({
    where: { starts: { gt: site.now() } },
    orderBy: { starts: "asc" },
    limit: 1,
  });
  return items[0] ?? null;
}

export async function readConcert(slug: string) {
  const concert = await site.data.concerts.get({ slug }, { currency: await currencyOfVisitor() });
  if (!concert) throw notFound();
  return {
    seo: concert.seo,
    slug: concert.slug,
    title: concert.title,
    tamil: concert.tamil,
    about: concert.about,
    hall: concert.hall,
    address: concert.address,
    when: momentIn(CHENNAI, concert.starts),
    over: concert.starts <= site.now(),
    price: concert.price.text,
    left: await site.data.tickets.left({ concertId: concert.id }),
  };
}

/** One ticket for each name. All of them, or none if the hall is too full. */
export async function buyTickets(slug: string, names: readonly string[], email: string) {
  const concert = await site.data.concerts.get({ slug }, { currency: await currencyOfVisitor() });
  if (!concert || concert.starts <= site.now()) throw notFound();
  return site.payments.start({
    title: `${concert.title}, ${names.length === 1 ? "1 ticket" : `${names.length} tickets`}`,
    amount: money.times(concert.price, names.length),
    creates: { tickets: names.map((name) => ({ concertId: concert.id, name, email })) },
    buyer: { email },
    returnTo: "/thank-you",
  });
}

/** Whoever has the link may see the ticket. */
export async function readTicket(token: string) {
  const ticket = await site.data.tickets.get({ link: token }, { include: { concert: true } });
  if (!ticket?.concert) throw notFound();
  const { title, tamil, hall, address, starts } = ticket.concert;
  return {
    name: ticket.name,
    arrived: ticket.arrived,
    number: ticket.id.slice(-6).toUpperCase(),
    concert: { title, tamil, hall, address, when: momentIn(CHENNAI, starts) },
  };
}
