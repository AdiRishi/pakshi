import { field, money } from "pakshi";

import { site } from "../site";

site.on("payment.paid", {
  name: "Confirm a lesson",
  async run({ created }) {
    for (const { email, link } of created.lessons)
      await site.system.email.send({
        to: email,
        subject: "Your riding lesson",
        text: `See or cancel your lesson here: ${link.url}`,
      });
  },
});

site.on("subscription.payment_failed", {
  name: "Say that a fee failed",
  async run({ subscription, buyer }) {
    const horse =
      subscription.for?.horses &&
      (await site.system.data.horses.get({ id: subscription.for.horses }));
    if (horse)
      await site.system.email.send({
        to: "staff",
        subject: `The fee for ${horse.name} failed`,
        text: `Pakshi has told ${buyer.email}.`,
      });
  },
});

site.studio.button("horses", "monthly-fee", {
  label: "Email the link for the monthly fee",
  needs: "horses.edit",
  async run({ record: { id, name, monthly, ownerName, ownerEmail } }) {
    const { url } = await site.system.payments.start({
      title: `Stable and feed for ${name}`,
      amount: monthly,
      every: "month",
      for: { horses: id },
      buyer: { name: ownerName, email: ownerEmail },
      returnTo: "/thank-you",
    });
    await site.system.email.send({
      to: ownerEmail,
      subject: `The stable for ${name}`,
      text: `${monthly.text} a month. Set it up here: ${url}`,
    });
    return `Sent to ${ownerEmail}.`;
  },
});

site.studio.button("horses", "bill", {
  label: "Send a bill",
  needs: "horses.edit",
  input: { what: field.text(), amount: field.money({ currency: "GBP" }) },
  async run({ record, input: { what, amount } }) {
    const { url } = await site.system.payments.start({
      title: `${what}, ${record.name}`,
      amount,
      for: { horses: record.id },
      once: crypto.randomUUID(), // Every press is a bill of its own.
      buyer: { name: record.ownerName, email: record.ownerEmail },
      returnTo: "/thank-you",
    });
    await site.system.email.send({
      to: record.ownerEmail,
      subject: `${what} for ${record.name}`,
      text: `${amount.text}, please pay here: ${url}\n\nYour horse's page: ${record.link.url}`,
    });
    return `Sent to ${record.ownerEmail}.`;
  },
});

site.studio.button("lessons", "sorry", {
  label: "Give £10 back",
  needs: "payments.refund",
  async run({ record }) {
    await site.system.payments.refund(
      { lessons: record.id },
      { amount: money(10, "GBP"), keep: true, once: "sorry" },
    );
    return `${record.name} gets £10 back, and still comes.`;
  },
});
