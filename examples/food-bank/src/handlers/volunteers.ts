import { site } from "../site";

site.action("volunteers", "take-on", {
  label: "Take on, and send an invitation",
  confirm: "They can then see today's parcels and vans.",
  dealsWithIt: true,
  async run({ record: { name, email } }) {
    const account = await site.accounts.add({ name, email }, { invite: true });
    // Somebody who sends families for a partner has an account already.
    await site.accounts.update(account.id, { warehouse: true });
    return `${name} can sign in and open the warehouse.`;
  },
});
