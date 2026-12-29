import { expect, it } from "vitest";

import { isLookalike, plainAddress } from "../../../src/fields/lookalikes.ts";

it("finds an address that only looks like the one before, and writes it as a browser does", () => {
  // The first "o" is a Russian letter.
  const other = "https://sch\u043Eol.example/pay";
  expect(isLookalike("https://school.example/pay", other)).toBe(true);
  expect(plainAddress(other)).toMatch(/^https:\/\/xn--[a-z0-9-]+\.example\/pay$/u);
  expect(isLookalike("https://school.example/pay", "https://schule.example/pay")).toBe(false);
  expect(plainAddress("https://school.example/pay")).toBe("https://school.example/pay");
});
