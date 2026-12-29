import { expect, it } from "vitest";

import { local } from "../local";

import css from "../../src/styles.css?url";

it("links the site stylesheet and puts the club navigation above the home page", async () => {
  const reader = await local.visitor();
  const page = await reader.fetch("/");
  expect(page.status).toBe(200);
  const html = await page.text();
  expect(html).toContain(`rel="stylesheet" href="${css}"`);
  const header = /<header\b[^>]*>(.*?)<\/header>.*<main\b/su.exec(html)?.[1];
  expect(header).toMatch(/href="\/"[^>]*>Harbour Club</u);
  expect(header).toContain('href="mailto:crew@club.example"');
});
