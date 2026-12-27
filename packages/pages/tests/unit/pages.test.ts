import Color from "@img/colour";
import { expect, it } from "vitest";

import { inBold, palettesFor } from "../../src/index.ts";

function expectContrast(role: string, foreground: string, background: string, minimum = 4.5) {
  const ratio = Color(foreground).contrast(Color(background));
  expect(ratio, `${role}: ${foreground} on ${background}`).toBeGreaterThanOrEqual(minimum);
}

function expectReadable(palette: ReturnType<typeof palettesFor>["light"]) {
  const { background, text, muted, accent, danger, onAccent, edge } = palette;
  expectContrast("label", text, background);
  expectContrast("hint", muted, background);
  expectContrast("link", accent, background);
  expectContrast("error", danger, background);
  expectContrast("button label", onAccent, accent);
  expectContrast("field border", edge, background, 3);
  expectContrast("notice and secondary button on hover", palette.onSoft, palette.soft);
  expectContrast("delete button on hover", palette.dangerOnSoft, palette.soft);
}

it.each([
  ["black on black", { background: "#000000", text: "#000000", accent: "#000000" }],
  ["sky blue on white", { background: "#ffffff", text: "#87cefa", accent: "#87cefa" }],
  ["orange on middle grey", { background: "#777777", text: "#f97316", accent: "#f97316" }],
  ["a blue link on navy", { background: "#0f172a", text: "#f8fafc", accent: "#1d4ed8" }],
  ["green on pink", { background: "#ff77ff", text: "#00ff77", accent: "#ff00ff" }],
  ["an error on red", { background: "#b42318" }],
])("keeps text and controls readable with %s", (_, look) => {
  const { light } = palettesFor(look);
  expect(light.background).toBe(look.background);
  expectReadable(light);
});

it("keeps a yellow accent on dark pages and adjusts it on light pages", () => {
  const { light, dark } = palettesFor({ accent: "#ffcc00" });
  expect(dark.accent).toBe("#ffcc00");
  expectReadable(light);
  expectReadable(dark);
});

it("keeps text, notices and controls readable in both default themes", () => {
  const { light, dark } = palettesFor();
  expect(Color(light.background).isLight()).toBe(true);
  expect(Color(dark.background).isDark()).toBe(true);
  expectReadable(light);
  expectReadable(dark);
});

it("keeps the site's readable colours on the page and its notices in both modes", () => {
  const look = { background: "#f7ead3", text: "#3c1a4f", accent: "#a3271b" };
  const { light, dark } = palettesFor(look);
  expect(light).toMatchObject({ ...look, onSoft: look.text, dangerOnSoft: light.danger });
  expect(dark).toEqual(light);
});

it("overrides the accent in dark mode and inherits the site's readable text colour", () => {
  const look = { background: "#ffffff", text: "#767676", accent: "#a3271b" };
  const night = { background: "#000000", accent: "#58dcb9" };
  const { light, dark } = palettesFor({ ...look, dark: night });
  expect(light).toMatchObject(look);
  expect(dark).toMatchObject({ ...night, text: "#767676" });
});

it("keeps grey text on white while making a tinted account notice readable", () => {
  const look = { background: "#ffffff", text: "#767676" };
  const { light } = palettesFor(look);
  expect(light).toMatchObject(look);
  expect(light.soft).not.toBe(light.background);
  expectContrast("saved account notice", light.onSoft, light.soft);
});

it("escapes the sign-in message and emphasises only the address", () => {
  expect(inBold("Sent to <a&b@example.com> & copied.", "a&b@example.com").text).toBe(
    "Sent to &lt;<strong>a&amp;b@example.com</strong>&gt; &amp; copied.",
  );
});

it("leaves the message as plain text when the address is absent or empty", () => {
  expect(inBold("Check mail & spam.", "a@example.com").text).toBe("Check mail &amp; spam.");
  expect(inBold("Sent.", "").text).toBe("Sent.");
});
