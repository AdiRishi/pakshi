import type { SiteLook } from "@repo/definition";
import { describe, expect, it } from "vitest";

import { lookOf } from "../../src/writing/look.ts";

/** How WCAG measures whether people can tell two colours apart. */
function contrast(one: string, other: string) {
  const [dark = 0, light = 0] = [one, other]
    .map((colour) => {
      const [red = 0, green = 0, blue = 0] = [1, 3, 5].map((at) => {
        const share = Number.parseInt(colour.slice(at, at + 2), 16) / 255;
        return share <= 0.04045 ? share / 12.92 : ((share + 0.055) / 1.055) ** 2.4;
      });
      return 0.2126 * red + 0.7152 * green + 0.0722 * blue;
    })
    .toSorted((a, b) => a - b);
  return (light + 0.05) / (dark + 0.05);
}

const pale: SiteLook = {
  background: "#ffffff",
  foreground: "#eeeeee",
  primary: "#f5f5f5",
  primaryForeground: "#ffffff",
  muted: "#111111",
  mutedForeground: "#222222",
};
const dark: SiteLook = {
  background: "#0f172a",
  foreground: "#f8fafc",
  primary: "#38bdf8",
  primaryForeground: "#f8fafc",
  muted: "#1e293b",
  mutedForeground: "#94a3b8",
  border: "#334155",
  radius: "4px",
  font: '"Plus Jakarta Sans"',
};

describe("whatever the stylesheet says", () => {
  it.each([
    ["pale", pale],
    ["dark", dark],
    ["dark with a white main colour", { ...dark, primary: "#f8fafc" }],
    ["only a dark background", { background: "#0f172a" }],
    ["a yellow button", { background: "#fffdf8", primary: "#ffd233" }],
    ["nothing", {}],
  ] satisfies [string, SiteLook][])(
    "people can read every text on a light email, and see its button: %s",
    (_, look) => {
      const seen = lookOf({ look, pages: {} });
      expect(contrast(seen.background, "#000000")).toBeGreaterThan(10);
      // The yellow has 1.4, and people see it. The pale grey has 1.1.
      expect(contrast(seen.primary, seen.background)).toBeGreaterThan(1.3);
      for (const [text, behind] of [
        [seen.foreground, seen.background],
        [seen.foreground, seen.muted],
        [seen.mutedForeground, seen.background],
        [seen.mutedForeground, seen.muted],
        [seen.primaryForeground, seen.primary],
        [seen.link, seen.background],
      ] as const)
        expect(contrast(text, behind)).toBeGreaterThanOrEqual(4.5);
    },
  );
});

it("keeps the colours of a site that people can read, and of a dark one its main colour and letters", () => {
  const plum = {
    background: "#fffdf8",
    foreground: "#3c1a4f",
    primary: "#c93a12",
    muted: "#f1eadf",
  };
  expect(lookOf({ look: plum, pages: {} })).toMatchObject(plum);
  const seen = lookOf({ look: dark, pages: {} });
  expect(seen).toMatchObject({
    background: "#ffffff",
    primary: "#38bdf8",
    radius: "4px",
  });
  const families = seen.font.split(", ");
  expect(families[0]).toBe("Plus Jakarta Sans");
  expect(families).toContain("Arial");
  expect(families.at(-1)).toBe("sans-serif");
});
