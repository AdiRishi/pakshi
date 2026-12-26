import { field } from "pakshi";

import { collects, waiting } from "../rules";
import { unpack } from "../server/parcels";
import { withVan } from "../server/referrals";
import { site } from "../site";

site.studio.button("referrals", "plan", {
  label: "Yes, plan it",
  needs: "referrals.edit",
  when: { status: { in: [waiting, "Cancelled"] } },
  async run({ record, staff }) {
    const check = `${record.check ?? ""} ${staff.name} said yes.`.trim();
    await site.system.data.referrals.update(record.id, { status: "To pack", check, answer: null });
    return "It is planned.";
  },
});

site.studio.button("referrals", "move", {
  label: "Move to another day",
  needs: "referrals.edit",
  when: { status: { in: [waiting, "To pack", "Packed", "Nobody home", "Didn't come"] } },
  input: { day: field.date({ label: "To which day?" }) },
  async run({ record, input: { day } }) {
    // A parcel that came back is still packed, unless staff put its food back.
    const unpacked = record.status === waiting ? waiting : "To pack";
    const status = record.items?.length ? "Packed" : unpacked;
    if (record.by === collects) await site.system.data.referrals.update(record.id, { day, status });
    else await withVan((by) => site.system.data.referrals.update(record.id, { day, by, status }));
    return "Moved.";
  },
});

site.studio.button("referrals", "handed-over", {
  label: "They have it",
  needs: "referrals.edit",
  when: { status: { in: ["Packed", "Nobody home", "Didn't come"] } },
  async run({ record }) {
    await site.system.data.referrals.update(record.id, { status: "Handed over" });
    return "Marked as handed over.";
  },
});

site.studio.button("referrals", "unpack", {
  label: "Put the food back into the stock",
  needs: "referrals.edit",
  when: { status: { in: ["Packed", "Nobody home", "Didn't come"] } },
  confirm: "Everything in this parcel counts as stock again.",
  async run({ record }) {
    await unpack(record, record.status === "Packed" ? "To pack" : record.status);
    return "The food is back in the stock.";
  },
});

site.studio.button("referrals", "cancel", {
  label: "Cancel this parcel",
  needs: "referrals.edit",
  when: { status: { in: [waiting, "To pack"] } },
  input: { answer: field.text({ label: "What should the partner read?", maxLength: 200 }) },
  async run({ record, input: { answer } }) {
    await site.system.data.referrals.update(record.id, { status: "Cancelled", answer });
    return "Cancelled. The partner sees your answer in their list.";
  },
});

site.studio.report("unfinished", {
  label: "Parcels from earlier days",
  needs: "referrals.read",
  help: "Nobody said what happened to these. Open them under Families and parcels.",
  columns: {
    day: field.date(),
    status: field.text(),
    name: field.text(),
    by: field.text({ label: "How it gets there" }),
  },
  async rows() {
    const left = await site.system.data.referrals.all({
      where: { day: { lt: site.today() }, status: { in: [waiting, "To pack", "Packed"] } },
      orderBy: { day: "asc" },
      withPrivate: true,
    });
    return left.map(({ day, status, name, by }) => ({ day, status, name, by }));
  },
});
