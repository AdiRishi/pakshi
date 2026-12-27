import { field, money } from "pakshi";

import { priceOf } from "../prices";
import { site } from "../site";

site.on("payment.paid", {
  name: "Confirm a stay",
  async run({ payment, created }) {
    for (const { name, email, link, owed } of created.stays)
      if (email)
        await site.system.email.send({
          to: email,
          subject: "Your beds are booked",
          text: `Dear ${name}, see or cancel your stay here: ${link.url}\n\n${owed.text} is left to pay.`,
        });
    if (payment.for?.stays && payment.once === "rest")
      await site.system.data.stays.update(payment.for.stays, { owed: money(0, "GBP") });
  },
});

site.job("ask-for-the-rest", {
  cron: "0 9 * * *",
  async run() {
    for await (const stay of site.system.data.stays.all({
      where: {
        arrives: { gt: site.today(), lte: site.today({ days: 7 }) },
        paymentId: { not: null },
      },
    })) {
      if (!stay.email || !stay.owed.minorUnits) continue;
      const { url } = await site.system.payments.start({
        title: `The rest, ${stay.arrives} to ${stay.leaves}`,
        amount: stay.owed,
        for: { stays: stay.id },
        once: "rest",
        buyer: { name: stay.name, email: stay.email },
        returnTo: "/paid",
      });
      await site.system.email.send({
        to: stay.email,
        subject: "See you next week",
        text: `Please pay the rest, ${stay.owed.text}, here: ${url}`,
        once: `rest:${stay.id}`,
      });
    }
  },
});

site.action("dorms", "phone-booking", {
  label: "Book by phone",
  needs: "dorms.edit",
  input: {
    name: field.text(),
    people: field.number({ min: 1 }),
    arrives: field.date(),
    leaves: field.date(),
  },
  async run({ record, input }) {
    const total = await priceOf(site.system.data.seasons, input);
    if (!total) return "Add a season with a price first.";
    await site.system.data.stays.create({ ...input, dormId: record.id, total, owed: total });
    return `${input.name} pays ${total.text} on arrival.`;
  },
});

site.on("subscription.ended", {
  name: "Say that a locker is free",
  async run({ removed }) {
    for (const { name } of removed.lockers)
      await site.system.email.send({
        to: { staff: "lockers.read" },
        subject: "A locker is free",
        text: `${name} doesn't rent one any more.`,
      });
  },
});

site.report("arrivals", {
  label: "Who arrives",
  needs: "any staff",
  columns: {
    day: field.date(),
    name: field.text(),
    people: field.number(),
    owed: field.money({ currency: "GBP" }),
  },
  async rows() {
    const { items } = await site.system.data.stays.list({
      where: { arrives: { gte: site.today() } },
      orderBy: { arrives: "asc" },
      limit: 100,
    });
    return items.map(({ arrives, name, people, owed }) => ({ day: arrives, name, people, owed }));
  },
});
