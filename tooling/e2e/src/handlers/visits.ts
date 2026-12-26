import { field } from "pakshi";

import { site } from "../site";

site.studio.button("visits", "confirm", {
  label: "Confirm a day",
  needs: "visits.edit",
  when: { status: "Waiting" },
  confirm: "The family gets an email with the day that you choose.",
  input: { day: field.date({ label: "Which day?" }) },
  async run({ record, input }) {
    if (!record.days.some(({ day }) => day === input.day))
      return "The family didn't offer this day. Nothing was changed.";
    await site.system.data.visits.update(record.id, { status: "Confirmed", visitOn: input.day });
    return `${record.family} are coming on ${input.day}`;
  },
});

site.studio.button("visits", "decline", {
  label: "Decline",
  needs: "visits.edit",
  when: { status: "Waiting" },
  confirm: "The family gets an email that this doesn't work.",
  async run({ record }) {
    await site.system.data.visits.update(record.id, { status: "Declined" });
  },
});

site.studio.tile("visits-waiting", {
  label: "Visits without a day",
  needs: "visits.read",
  async run() {
    const waiting = { status: "Waiting" } as const;
    const value = await site.system.data.visits.count({ where: waiting });
    return { value, to: { collection: "visits", where: waiting } };
  },
});

site.studio.report("visits-by-month", {
  label: "Visits by month",
  needs: "visits.read",
  help: "How many families have come, or are going to.",
  columns: { month: field.text(), families: field.number(), children: field.number() },
  async rows() {
    const months = new Map<string, { families: number; children: number }>();
    for await (const { visitOn, children } of site.system.data.visits.all({
      where: { status: "Confirmed" },
    })) {
      const month = visitOn?.slice(0, 7) ?? "";
      const sum = months.get(month) ?? { families: 0, children: 0 };
      months.set(month, { families: sum.families + 1, children: sum.children + children });
    }
    return [...months].map(([month, sum]) => ({ month, ...sum }));
  },
});
