import { money, type Money } from "pakshi";

import { recentPurchases } from "../membership";
import { site } from "../site";
import { momentIn } from "../when";
import { sendCallLinks } from "./calls";

const inItsColumn = (amount: Money<"INR"> | Money<"GBP">) =>
  amount.currency === "INR" ? { rupees: amount } : { pounds: amount };

site.on("payment.paid", async ({ eventId, payment, created }) => {
  if (payment.amount.minor)
    await site.data.ledger.upsert(
      { event: eventId },
      {
        at: payment.paidAt ?? site.now(),
        what: payment.title,
        kind: "In",
        payment: payment.id,
        ...inItsColumn(payment.amount),
      },
    );

  for (const { id, classId, starts, who, timeZone } of created.bookings) {
    await sendCallLinks.start({ kind: "class", visitId: id, starts }, { id });
    const weekly = await site.data.classes.get(classId);
    await site.email.send({
      to: payment.buyer.email,
      subject: `${who} has a place on ${momentIn(timeZone, starts)}`,
      text: `Lovely! I have written ${who} down for ${weekly?.title ?? "the class"}.\n\nThe link for the call comes the day before, and again an hour before. Bring water, and hum something on the way.\n\nIf you can’t come, cancel at least 24 hours before, and you get back what you paid with: ${site.url("/you")}`,
    });
  }

  for (const { id, starts, who, timeZone } of created.lessons) {
    await sendCallLinks.start({ kind: "lesson", visitId: id, starts }, { id });
    await site.email.send({
      to: payment.buyer.email,
      subject: `A lesson for ${who} on ${momentIn(timeZone, starts)}`,
      text: `Forty-five minutes, only us. Think of one phrase that has been bothering ${who}, and we start there.\n\nThe link for the call comes the day before, and again an hour before. You can cancel until 24 hours before: ${site.url("/you")}`,
    });
  }

  const [first] = created.tickets;
  if (first) {
    const concert = await site.data.concerts.get(first.concertId);
    await site.email.send({
      to: first.email,
      subject: `Your tickets for ${concert?.title ?? "the concert"}`,
      text: `Each name has a ticket of its own. Show it at the door, on your phone or on paper.\n\n${created.tickets.map(({ name, link }) => `${name}: ${link.url}`).join("\n\n")}`,
    });
  }

  // The refund also ends the access that the course gave, and the membership opens it again.
  if (payment.subscription && !payment.renewal && payment.accountId)
    for (const { paymentId } of await recentPurchases(payment.accountId))
      if (paymentId) await site.payments.refund(paymentId);
});

site.on("payment.refunded", async ({ eventId, payment }) => {
  if (!payment.refunded?.minor) return;
  let before = money(0, payment.refunded.currency);
  for await (const line of site.data.ledger.all({ where: { payment: payment.id, kind: "Back" } })) {
    const amount = line.rupees ?? line.pounds;
    if (amount && line.event !== eventId) before = money.add(before, amount);
  }
  const back = money.subtract(payment.refunded, before);
  await site.data.ledger.upsert(
    { event: eventId },
    {
      at: site.now(),
      what: payment.title,
      kind: "Back",
      payment: payment.id,
      ...inItsColumn(back),
    },
  );
  await site.email.send({
    to: payment.buyer.email,
    subject: `${back.text} is on its way back to you`,
    text: `It is for: ${payment.title}.\n\nBanks take their time, so give it up to ten days.`,
  });
});
