import { site } from "../site";
import { momentIn } from "../when";
import { sendCallLinks, sendCancellation } from "./timetable";

site.on("payment.paid", {
  name: "Confirm a class",
  async run({ payment, created, eventId }) {
    if (payment.source !== "site" || payment.renewal) return;
    for (const booking of created.bookings) {
      const { id, classId, starts, who, timeZone } = booking;
      if (await site.system.data.daysOff.get({ classId, starts })) {
        await site.system.payments.refund(payment.id);
        const back = created.freePlaces.length
          ? "You can use your free place again."
          : `I’ve requested a refund of ${payment.amount.text}.`;
        await sendCancellation(
          booking,
          payment.buyer.email,
          `I had to call off ${who}’s class before I could confirm your booking. ${back}`,
        );
        continue;
      }
      await sendCallLinks.start({ kind: "class", visitId: id, starts }, { id });
      const weekly = await site.system.data.classes.get({ id: classId });
      await site.system.email.send({
        to: payment.buyer.email,
        once: `${eventId}:${id}`,
        subject: `${who} has a place on ${momentIn(timeZone, starts)}`,
        text: `Lovely! I have written ${who} down for ${weekly?.title ?? "the class"}.\n\nThe link for the call comes the day before, and again an hour before. Bring water, and hum something on the way.\n\nIf you can’t come, cancel at least 24 hours before, and you get back what you paid with: ${site.url("/you")}`,
      });
    }

    for (const { id, starts, who, timeZone } of created.lessons) {
      await sendCallLinks.start({ kind: "lesson", visitId: id, starts }, { id });
      await site.system.email.send({
        to: payment.buyer.email,
        once: `${eventId}:${id}`,
        subject: `A lesson for ${who} on ${momentIn(timeZone, starts)}`,
        text: `Forty-five minutes, only us. Think of one phrase that has been bothering ${who}, and we start there.\n\nThe link for the call comes the day before, and again an hour before. You can cancel until 24 hours before: ${site.url("/you")}`,
      });
    }

    const [first] = created.tickets;
    if (first) {
      const concert = await site.system.data.concerts.get({ id: first.concertId });
      await site.system.email.send({
        to: first.email,
        once: eventId,
        subject: `Your tickets for ${concert?.title ?? "the concert"}`,
        text: `Each name has a ticket of its own. Show it at the door, on your phone or on paper.\n\n${created.tickets.map(({ name, link }) => `${name}: ${link.url}`).join("\n\n")}`,
      });
    }
  },
});
