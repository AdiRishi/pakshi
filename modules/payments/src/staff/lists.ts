import type { MoneyTable } from "@repo/fields";

import { standings } from "../contract/staff.ts";
import { takenByHand, ways } from "../rules/by-hand.ts";
import { periods } from "../rules/periods.ts";
import { standing } from "./lines.ts";

export const paymentsTable: MoneyTable = {
  name: "payments",
  amount: "amount",
  latest: "coalesce(paid_at, created_at)",
  createdAt: "created_at",
  filters: {
    at: { field: { kind: "datetime" }, value: "coalesce(paid_at, created_at)" },
    standing: {
      field: { kind: "select", options: standings },
      value: standing,
    },
    way: {
      field: { kind: "select", options: ["online", ...ways] },
      value: `(SELECT iif(a.provider = '${takenByHand}', a.account, 'online')
        FROM payments_attempts a WHERE a.id = payments.paid_by)`,
    },
  },
};
export const membershipsTable: MoneyTable = {
  name: "payments_subscriptions",
  amount: "price",
  latest: "created_at",
  createdAt: "created_at",
  filters: {
    every: { field: { kind: "select", options: periods }, value: "coalesce(span, every)" },
    paidUntil: { field: { kind: "datetime" }, value: "paid_until" },
  },
};
