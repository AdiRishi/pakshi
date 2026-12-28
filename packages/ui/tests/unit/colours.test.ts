import { readFile } from "node:fs/promises";
import { join } from "node:path";

import { expect, test } from "vitest";

type Oklch = readonly [lightness: number, chroma: number, hue: number];

const css = await readFile(join(import.meta.dirname, "../../src/tokens.css"), "utf8");

/** What a colour of the theme is on a light and on a dark screen. */
function read(name: string) {
  const oklch = String.raw`oklch\(([\d.]+) ([\d.]+) ([\d.]+)\)`;
  const [, ...numbers] =
    new RegExp(String.raw`--ui-${name}: light-dark\(${oklch}, ${oklch}\)`, "u").exec(css) ?? [];
  const [l1 = NaN, c1 = NaN, h1 = NaN, l2 = NaN, c2 = NaN, h2 = NaN] = numbers.map(Number);
  return { light: [l1, c1, h1], dark: [l2, c2, h2] } as const;
}

/** https://www.w3.org/TR/css-color-4/#color-conversion-code and WCAG's relative luminance. */
function luminance([lightness, chroma, hue]: Oklch) {
  const angle = (hue * Math.PI) / 180;
  const [a, b] = [chroma * Math.cos(angle), chroma * Math.sin(angle)];
  const long = (lightness + 0.3963377774 * a + 0.2158037573 * b) ** 3;
  const medium = (lightness - 0.1055613458 * a - 0.0638541728 * b) ** 3;
  const short = (lightness - 0.0894841775 * a - 1.291485548 * b) ** 3;
  const shown = (part: number) => Math.min(1, Math.max(0, part));
  const red = shown(4.0767416621 * long - 3.3077115913 * medium + 0.2309699292 * short);
  const green = shown(-1.2684380046 * long + 2.6097574011 * medium - 0.3413193965 * short);
  const blue = shown(-0.0041960863 * long - 0.7034186147 * medium + 1.707614701 * short);
  return 0.2126 * red + 0.7152 * green + 0.0722 * blue;
}

function contrast(one: Oklch, other: Oklch) {
  const [dark = NaN, light = NaN] = [luminance(one), luminance(other)].toSorted((a, b) => a - b);
  return (light + 0.05) / (dark + 0.05);
}

const planes = ["canvas", "background", "muted", "accent"];

test.each([
  // WCAG 1.4.3 for text, and 1.4.11 for the edge of a field and the focus.
  { minimum: 4.5, names: ["foreground", "muted-foreground", "primary"], on: planes },
  { minimum: 4.5, names: ["success", "warning", "destructive"], on: planes },
  { minimum: 4.5, names: ["primary-foreground"], on: ["primary"] },
  { minimum: 4.5, names: ["solid-foreground"], on: ["solid"] },
  { minimum: 3, names: ["input", "ring"], on: planes },
])("$names can be seen wherever they stand, at $minimum to 1", ({ minimum, names, on }) => {
  const found = names.flatMap((name) =>
    on.flatMap((plane) =>
      (["light", "dark"] as const).map((scheme) => ({
        pair: `${name} on ${plane}, ${scheme}`,
        ratio: contrast(read(name)[scheme], read(plane)[scheme]),
      })),
    ),
  );
  expect(found.filter(({ ratio }) => !(ratio >= minimum))).toEqual([]);
});
