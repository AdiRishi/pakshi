import { refused } from "pakshi";

import { pack } from "../packing";
import { site } from "../site";

site.action("parcels", "pack", {
  label: "Mark as packed",
  needs: "parcels.edit",
  when: { packed: false },
  async run({ record }) {
    try {
      await pack(record);
      return "Packed. The stock is up to date.";
    } catch (error) {
      if (refused(error, "condition"))
        return "Someone else packed or changed this parcel. Nothing was saved.";
      if (refused(error, "out_of_range"))
        return "There isn't enough stock for this parcel. Nothing was saved.";
      throw error;
    }
  },
});

site.action("referrals", "collected", {
  label: "Mark as collected",
  needs: "referrals.edit",
  when: { status: "packed" },
  confirm: "The school gets an email.",
  async run({ record }) {
    await site.system.batch(({ referrals }, { emit }) => {
      referrals.update(
        record.id,
        { status: "collected" },
        { if: { version: record.version, status: "packed" } },
      );
      emit("parcel.collected", { referralId: record.id });
    });
  },
});

site.on("parcel.collected", {
  name: "Notify the school",
  async run({ referralId }) {
    const referral = await site.system.data.referrals.get({ id: referralId });
    if (!referral) return;
    const account = await site.system.accounts.get({ id: referral.accountId });
    if (!account) return;
    await site.system.email.send({
      to: account.email,
      subject: `The ${referral.family} family has their parcel`,
      text: `They collected it today. You can see all your referrals at ${site.url("/")}`,
      once: `collected:${referralId}`,
    });
  },
});
