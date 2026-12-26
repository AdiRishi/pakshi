import { expect, it } from "vitest";

import { lookIn } from "../src/look.ts";

it("reads the colours, letters and corners of a stylesheet as a mail program knows them", () => {
  const { look, problems } = lookIn(`
    @import "tailwindcss";
    @custom-variant dark (&:is(.dark *));
    @theme inline {
      --color-background: var(--background);
      --font-sans: "Sofia Sans Variable", sans-serif;
    }
    :root {
      --background: #fff;
      --foreground: hsl(20 80% 40%);
      --primary: oklch(0.55 0.2 270);
      --primary-foreground: light-dark(white, black);
      --muted: 0 0% 100%;
      --border: rgb(0 0 0 / 10%);
      --radius: var(--corner, 0.625rem);
      --muted-foreground: var(--missing, rgb(var(--none, 1 2 3)));
      --font-heading: x(a;color:red);
    }
    .dark { --background: #000; }
    @media (width < 40rem) { :root { --radius: 0; } }
  `);
  expect(look).toEqual({
    background: "#ffffff",
    foreground: "#b84b14",
    primary: "#4761e4",
    primaryForeground: "#ffffff",
    muted: "#ffffff",
    mutedForeground: "#010203",
    radius: "10px",
    font: '"Sofia Sans Variable", sans-serif',
  });
  // Nothing of it can end the style of an email and begin another one.
  expect(problems).toEqual([expect.stringContaining("Emails leave out --font-heading")]);
});

it("keeps the colours of a site that has copied blocks, wherever their defaults stand", () => {
  const own = "@theme { --color-primary: #8b2e22; }";
  const defaults =
    "@theme default inline { --color-primary: var(--primary, CanvasText); --color-border: var(--border, color-mix(in oklab, currentColor 18%, transparent)); }";
  for (const css of [own + defaults, defaults + own])
    expect(lookIn(css).look).toEqual({ primary: "#8b2e22" });
});
