import { field } from "pakshi";

import { site } from "../site";

const howToSignIn = () =>
  `Sign in here with this email address. You need no password: we send you a code each time.\n\n${site.url("/desk")}`;

site.action("partners", "invite", {
  label: "Invite a person",
  input: {
    name: field.text({ label: "Their name" }),
    email: field.text({ label: "Their email", format: "email" }),
  },
  async run({ record, input: { name, email } }) {
    const account = await site.accounts.add({ name, email });
    if (account.partnerId && account.partnerId !== record.id)
      return `${email} already sends families for another partner. Delete their account under People first.`;
    await site.accounts.update(account.id, { partnerId: record.id });
    await site.email.send({
      to: email,
      subject: "Send families to the Tamar Valley Food Bank",
      text: `Dear ${name},\n\nYou can now send families to us for ${record.name}, and see what happened to them.\n\n${howToSignIn()}`,
    });
    return `${name} has an email that says how to sign in.`;
  },
});

site.action("volunteers", "take-on", {
  label: "Take on, and send an invitation",
  confirm: "They can then see today's parcels and vans. The offer leaves this list.",
  async run({ record: { id, name, email } }) {
    const account = await site.accounts.add({ name, email });
    await site.accounts.update(account.id, { warehouse: true });
    await site.email.send({
      to: email,
      subject: "Welcome to the warehouse",
      text: `Dear ${name},\n\nThank you for helping. On your phone you see today's parcels and vans, and you write down what people bring.\n\n${howToSignIn()}`,
    });
    await site.data.volunteers.delete(id);
    return `${name} has an email that says how to sign in.`;
  },
});
