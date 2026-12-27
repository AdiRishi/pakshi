import { expect, it } from "vitest";

import { lookIn } from "../../src/look.ts";

it("keeps the light palette, type and corner radius in email", () => {
  const { look } = lookIn(`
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
});

it("omits an invalid heading font and names the token the author needs to fix", () => {
  const { look, problems } = lookIn(":root { --font-heading: x(a;color:red); }");
  expect(look.headingFont).toBeUndefined();
  expect(problems).toContainEqual(expect.stringContaining("--font-heading"));
});
