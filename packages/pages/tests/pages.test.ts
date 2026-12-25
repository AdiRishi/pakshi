import { expect, it } from "vitest";

import { chooseLanguage, palettesFor } from "../src/index.ts";

/** The contrast of two colours, as https://www.w3.org/TR/WCAG22/#dfn-contrast-ratio has it. */
function contrast(one: string, other: string) {
  const luminance = (colour: string) =>
    [0.2126, 0.7152, 0.0722].reduce((sum, weight, place) => {
      const part = Number.parseInt(colour.slice(1 + place * 2, 3 + place * 2), 16) / 255;
      return sum + weight * (part <= 0.04045 ? part / 12.92 : ((part + 0.055) / 1.055) ** 2.4);
    }, 0);
  const [dark = 0, light = 0] = [luminance(one), luminance(other)].toSorted((a, b) => a - b);
  return (light + 0.05) / (dark + 0.05);
}

it("knows what WCAG says about black and white", () => {
  expect(contrast("#000000", "#ffffff")).toBe(21);
});

it("keeps a page readable, whatever colours the site has", () => {
  const levels = ["00", "40", "77", "a0", "ff"];
  const colours = levels.flatMap((red) =>
    levels.flatMap((green) => levels.map((blue) => `#${red}${green}${blue}`)),
  );
  const worst = { text: 21, edge: 21 };
  for (const background of [undefined, ...colours])
    for (const accent of colours)
      // The text is as hard to read as the accent, wherever they are the same.
      for (const palette of Object.values(
        palettesFor({ accent, text: accent, ...(background !== undefined && { background }) }),
      )) {
        const { text, muted, accent: main, onAccent, danger, edge } = palette;
        const pairs = [text, muted, main, danger].map((one) => contrast(one, palette.background));
        worst.text = Math.min(worst.text, contrast(onAccent, main), ...pairs);
        worst.edge = Math.min(worst.edge, contrast(edge, palette.background));
      }
  expect(worst.text).toBeGreaterThanOrEqual(4.5);
  expect(worst.edge).toBeGreaterThanOrEqual(3);
});

it("has one look for everybody on a site with one background, and two with a dark one", () => {
  const look = { background: "#f7ead3", accent: "#a3271b" };
  const one = palettesFor(look);
  expect(one.dark).toEqual(one.light);
  const two = palettesFor({ ...look, dark: { background: "#0c2121", accent: "#58dcb9" } });
  expect(two.light).toEqual(one.light);
  expect(two.dark).toMatchObject({ background: "#0c2121", accent: "#58dcb9" });
});

it.each([
  ["fr-CA,fr;q=0.9,en;q=0.8", ["en-MU", "fr"], "fr"],
  ["en;q=0.5,fr", ["en-GB", "fr"], "fr"],
  ["en-US", ["fr"], "fr"],
  ["de", ["fr", "en"], "fr"],
  ["fr", ["hi"], "fr"],
  ["de", ["hi"], "en"],
])("for a browser that asks for %s on a site in %j, writes %s", (browser, site, texts) => {
  expect(chooseLanguage(browser, site).texts).toBe(texts);
});
