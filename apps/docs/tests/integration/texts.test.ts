import { expect, it } from "vitest";

import { readWelcome } from "../../src/welcome";
import { local } from "../local";

it("uses the address for each headline and shares the updated phone across languages", async () => {
  await local.publish(
    "welcome",
    { heading: "Welcome", phone: "020 0000 0001" },
    { language: "en" },
  );
  await local.publish(
    "welcome",
    { heading: "Bienvenue", phone: "020 0000 0002" },
    { language: "fr" },
  );
  const reader = await local.visitor(undefined, { headers: { "Accept-Language": "fr" } });
  expect(await reader.run(() => readWelcome())).toMatchObject({
    language: "fr",
    welcome: { heading: "Bienvenue", phone: "020 0000 0002" },
  });
  for (const [language, heading] of [
    ["en", "Welcome"],
    ["fr", "Bienvenue"],
  ]) {
    const page = await reader.fetch(`/${language}`);
    expect(page.status).toBe(200);
    const html = await page.text();
    expect(html).toContain(`<html lang="${language}"`);
    expect(html).toContain(`<h1>${heading}</h1>`);
    expect(html).toContain("<p>020 0000 0002</p>");
  }
});

it("takes a French reader to the club's translated sign-in form", async () => {
  const reader = await local.visitor();
  const page = await reader.fetch("/fr");
  expect(await page.text()).toContain('href="/pakshi/sign-in?language=fr"');
  const form = await reader.fetch("/pakshi/sign-in?language=fr");
  expect(form.status).toBe(200);
  const html = await form.text();
  expect(html).toContain("Accéder à mon compte");
  expect(html).toMatch(/<button\b[^>]*>Recevoir mon code<\/button>/u);
});
