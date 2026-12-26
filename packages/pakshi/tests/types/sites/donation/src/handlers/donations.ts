import { site } from "../site";

site.on("payment.paid", {
  name: "Thank the donor",
  async run({ payment }) {
    if (payment.source !== "site" || payment.metadata.kind !== "donation" || payment.renewal)
      return;
    const { buyer, amount, subscription } = payment;
    await site.system.email.send({
      to: buyer.email,
      subject: "Thank you for your donation",
      text: subscription
        ? `You give ${amount.text} every month. You can stop at any time: ${subscription.manageUrl}`
        : `Your ${amount.text} feeds a family for a week.`,
    });
  },
});
