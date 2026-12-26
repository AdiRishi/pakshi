import { pack } from "../packing";
import { site } from "../site";

site.studio.button("parcels", "pack", {
  label: "Mark as packed",
  needs: "parcels.edit",
  when: { packed: false },
  run: ({ record }) => pack(record),
});

site.studio.button("referrals", "collected", {
  label: "Mark as collected",
  needs: "referrals.edit",
  when: { status: "packed" },
  confirm: "The school gets an email.",
  async run({ record }) {
    const account = await site.system.accounts.get({ id: record.accountId });
    if (!account) return "The school no longer has an account.";
    // First, so that the button is still there if this stops halfway. `once` keeps it to one email.
    await site.system.email.send({
      to: account.email,
      subject: `The ${record.family} family has their parcel`,
      text: `They collected it today. You can see all your referrals at ${site.url("/")}`,
      once: `collected:${record.id}`,
    });
    await site.system.data.referrals.update(
      record.id,
      { status: "collected" },
      { if: { status: "packed" } },
    );
    return `Saved, and ${account.school} was told.`;
  },
});
