import { site } from "../site";

site.action("volunteers", "take-on", {
  label: "Take on, and send an invitation",
  confirm: "They can then see today's parcels and vans.",
  async run({ record: { id, name, email } }) {
    const account = await site.accounts.add({ name, email });
    await site.accounts.update(account.id, { warehouse: true });
    await site.email.send({
      to: email,
      subject: "Welcome to the warehouse",
      text: `Dear ${name},\n\nThank you for helping. On your phone you see today's parcels and vans, and you write down what people bring.\n\nSign in here with this email address. You need no password: we send you a code each time.\n\n${site.url("/desk")}`,
      once: `welcome:${id}`,
    });
    return `${name} has an email that says how to sign in.`;
  },
});
