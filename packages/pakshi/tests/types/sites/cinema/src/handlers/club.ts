import { site } from "../site";

site.on("access.started", async ({ account, collection, entryId }) => {
  if (collection !== "talks" || entryId !== "all") return;
  await site.system.email.send({
    to: "staff",
    subject: "A new Patron",
    text: `Thank ${account.name ?? account.email}.`,
  });
});

site.on("payment.paid", async ({ created }) => {
  for (const { link, email } of created.bookings)
    await site.system.email.send({
      to: email,
      subject: "Your seats",
      text: `Your booking, and the link for the evening: ${link.url}`,
    });
});
