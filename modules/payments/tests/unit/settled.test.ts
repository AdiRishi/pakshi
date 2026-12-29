import { expect, it } from "vitest";

import { matchSettled } from "../../src/rules/settled.ts";

const payment = { provider: "razorpay", account: "shop", reference: "pay_1", currency: "INR" };
const line = (amount: number, refunds: readonly string[] = []) => ({
  ...payment,
  amount,
  refunds,
});
const back = (refund: string, amount: number) =>
  ({ ...payment, kind: "back", refund, amount }) as const;

it("finds a refund by its name first, then by its amount, and none of them twice", () => {
  const items = [
    { ...payment, kind: "payment", refund: null, amount: 5000 },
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
