// @vitest-environment jsdom
import { readFile } from "node:fs/promises";
import { join } from "node:path";

import { expect, test } from "vitest";

const theme = document.createElement("style");
theme.textContent = await readFile(join(import.meta.dirname, "../../src/tokens.css"), "utf8");
document.head.append(theme);
const sample = document.createElement("span");
document.body.append(sample);

/** WCAG relative luminance uses linear sRGB channels, clipped to the display range. */
function luminance(name: string, scheme: "light" | "dark") {
  sample.style.colorScheme = scheme;
  sample.style.color = `color(from var(--ui-${name}) srgb-linear r g b)`;
  const colour = getComputedStyle(sample).color;
  const channels = /^color\(srgb-linear ([^/]+)\)$/u.exec(colour)?.[1];
  if (!channels) throw new Error(`Cannot read --ui-${name} in ${scheme}: ${colour}`);
  const [red = NaN, green = NaN, blue = NaN] = channels
    .split(" ")
    .map((part) => Math.min(1, Math.max(0, Number(part))));
  return 0.2126 * red + 0.7152 * green + 0.0722 * blue;
}

function contrast(one: number, other: number) {
  return (Math.max(one, other) + 0.05) / (Math.min(one, other) + 0.05);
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
        ratio: contrast(luminance(name, scheme), luminance(plane, scheme)),
      })),
    ),
  );
  expect(found.filter(({ ratio }) => !(ratio >= minimum))).toEqual([]);
});
