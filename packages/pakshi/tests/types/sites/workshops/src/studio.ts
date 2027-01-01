import { field } from "pakshi";
import type { StudioProps } from "pakshi/studio";

import { approve, site } from "./site";

const assign = site.action("requests", "assign", {
  label: "Assign",
  needs: "requests.edit",
  input: {
    urgent: field.boolean(),
    note: field.text({ optional: true }),
    places: field.number(),
    shift: field.select({ options: ["Morning", "Evening"] }),
    days: field.select({ options: ["Monday", "Friday"], many: true }),
    date: field.date(),
    label: field.text({ staff: "read" }),
  },
  run() {},
});

const queue = site.report("queue", {
  label: "Queue",
  needs: "requests.read",
  columns: {
    starts: field.datetime(),
    day: field.date(),
    places: field.number({ optional: true }),
    fee: field.money({ currency: "AUD" }),
  },
  rows: () => [],
});

const offices = site.report("offices", {
  label: "Offices",
  needs: "branches.read",
  columns: { address: field.text() },
  rows: () => [],
});

declare module "pakshi" {
  interface Register {
    actions: typeof assign | typeof approve;
    reports: typeof queue | typeof offices;
  }
}

export function useDesk({ openAction, useReport }: StudioProps, id: string) {
  openAction("requests", id, "approve");
  openAction("requests", id, "assign", { urgent: true, shift: "Morning" });
  openAction("requests", id, "assign", { note: "Call back", places: 2 });
  // @ts-expect-error A renamed action leaves no button here.
  openAction("requests", id, "aprove");
  // @ts-expect-error This action belongs to requests.
  openAction("branches", id, "assign");
  // @ts-expect-error Approval has no input.
  openAction("requests", id, "approve", { urgent: true });
  // @ts-expect-error A misspelled field cannot prefill the dialog.
  openAction("requests", id, "assign", { urget: true });
  const initial = { urgent: true, notes: "Call back" };
  // @ts-expect-error Studio rejects the entire dialog if one field is unknown.
  openAction("requests", id, "assign", initial);
  // @ts-expect-error A checkbox takes a boolean.
  openAction("requests", id, "assign", { urgent: 1 });
  // @ts-expect-error An empty initial value must be omitted.
  openAction("requests", id, "assign", { note: undefined });
  // @ts-expect-error Only current choices can be supplied.
  openAction("requests", id, "assign", { shift: "Night" });
  // @ts-expect-error Studio cannot prefill a multiple choice.
  openAction("requests", id, "assign", { days: "Monday" });
  // @ts-expect-error Studio cannot prefill a calendar field with text.
  openAction("requests", id, "assign", { date: "2027-01-01" });
  // @ts-expect-error Staff cannot prefill a read-only field.
  openAction("requests", id, "assign", { label: "Call back" });

  // @ts-expect-error The report was renamed.
  useReport("requests");
  const row = useReport("queue").data?.rows[0];
  const office = useReport("offices").data?.rows[0];
  if (!row) return;
  // @ts-expect-error Only the offices report has an address.
  row.address?.trim();
  // @ts-expect-error An earlier release may lack the column.
  row.starts.$date.trim();
  if (row.places !== undefined) {
    // @ts-expect-error An optional number can also be null.
    row.places.toFixed();
  }
  // @ts-expect-error The date is an ISO string.
  row.starts?.$date.toFixed();
  // @ts-expect-error Staff without payments.read receive masked amounts.
  row.fee?.$money[0].toFixed();
  return {
    starts: row.starts && new Date(row.starts.$date),
    day: row.day?.slice(0, 4),
    places: row.places?.toFixed(),
    fee: row.fee?.$money?.[0],
    address: office?.address?.trim(),
  };
}
