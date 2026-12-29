import { expect, it } from "vitest";

import { isLookalike, plainAddress } from "../../../src/fields/lookalikes.ts";

const original = "https://school.example/pay";
const cyrillic = "https://sch\u043Eol.example/pay";

it("warns when a Cyrillic letter disguises a changed payment link", () => {
  expect(isLookalike(original, cyrillic)).toBe(true);
  expect(isLookalike(original, "https://schule.example/pay")).toBe(false);
  expect(isLookalike(original, original)).toBe(false);
});

it("shows the browser hostname of the lookalike link and keeps its payment path", () => {
  expect(plainAddress(cyrillic)).toBe("https://xn--schol-lye.example/pay");
  expect(plainAddress(original)).toBe(original);
});
