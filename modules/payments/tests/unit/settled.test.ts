import { expect, it } from "vitest";

import { matchSettled } from "../../src/rules/settled.ts";

const line = (amount: number, refunds: readonly string[] = []) => ({
  amount,
  currency: "INR",
  reference: "pay_1",
  refunds,
});
const back = (refund: string, amount: number) =>
  ({ kind: "back", payment: "pay_1", refund, amount, currency: "INR" }) as const;

it("finds a refund by its name first, then by its amount, and none of them twice", () => {
  const items = [
    { kind: "payment", payment: "pay_1", refund: null, amount: 5000, currency: "INR" },
    back("rfnd_1", -1000),
    back("rfnd_2", -1000),
    back("rfnd_3", -300),
  ] as const;
  const lines = [
    line(5000),
    line(-1000, ["ours-a", "rfnd_2"]),
    line(-1000, ["ours-b"]),
    line(-1000, ["ours-c"]),
    line(-200, ["ours-d"]),
  ];
  const found = matchSettled(lines, items);
  expect(found.lines.map(({ item }) => item?.refund)).toEqual([
    null,
    "rfnd_2",
    "rfnd_1",
    undefined,
    undefined,
  ]);
  expect(found.others.map(({ refund }) => refund)).toEqual(["rfnd_3"]);
});

it("leaves a refund to the line that has its name, also if one without a name comes first", () => {
  const items = [back("rfnd_1", -1000), back("rfnd_2", -1000)];
  const lines = [line(-1000, ["ours-a"]), line(-1000, ["rfnd_1"])];
  expect(matchSettled(lines, items).lines.map(({ item }) => item?.refund)).toEqual([
    "rfnd_2",
    "rfnd_1",
  ]);
});
