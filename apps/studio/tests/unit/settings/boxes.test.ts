import type { Permission } from "@repo/definition";
import { expect, it } from "vitest";

import { tick } from "../../../src/settings/team/boxes.ts";

const choice = (name: Permission, ...comesWith: Permission[]) => ({ name, label: name, comesWith });
const choices = [
  choice("payments.read"),
  choice("orders.read"),
  choice("orders.edit", "orders.read", "payments.read"),
  choice("articles.read"),
  choice("articles.edit", "articles.read"),
  choice("website.read", "articles.read"),
  choice("website.edit", "website.read", "articles.edit"),
];

it("ticks what comes with a permission, and takes away what needs it", () => {
  const all = tick(choices, tick(choices, [], { name: "orders.edit", isOn: true }), {
    name: "website.edit",
    isOn: true,
  });
  expect(all.toSorted()).toEqual([
    "articles.edit",
    "articles.read",
    "orders.edit",
    "orders.read",
    "payments.read",
    "website.edit",
    "website.read",
  ]);
  // Whoever sees no amounts can't change orders, and still sees them.
  expect(tick(choices, all, { name: "payments.read", isOn: false })).not.toContain("orders.edit");
  expect(tick(choices, all, { name: "payments.read", isOn: false })).toContain("orders.read");
  // Two steps away.
  const without = tick(choices, all, { name: "articles.read", isOn: false });
  expect(without.toSorted()).toEqual(["orders.edit", "orders.read", "payments.read"]);
});
