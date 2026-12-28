import { expect, it } from "vitest";

import { convertFields } from "../../src/importing/values.ts";

it("converts a decimal fee to cents and refuses an ambiguous thousands separator", () => {
  const problems: string[] = [];
  const values = convertFields(
    { fee: { kind: "money", currency: "EUR" }, other: { kind: "money", currency: "EUR" } },
    { fee: "96.00", other: "96,000" },
    {
      key: "school",
      timeZone: "Indian/Mauritius",
      products: new Map(),
      namesPeople: false,
      idOf: () => null,
      refer: () => {},
      report: (path) => problems.push(path),
    },
  );
  expect(values).toEqual({ fee: { $money: [9600, "EUR"] } });
  expect(problems).toEqual(["other"]);
});
