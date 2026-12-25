import { startTestSite } from "pakshi/testing";
import { afterAll, expect, it } from "vitest";

import { greet } from "../src/pages";
import { site } from "../src/site";

const local = await startTestSite(site);
afterAll(() => local.stop());

it("answers a server function, a page and the clock", async () => {
  const asha = await local.visitor();
  const before = await asha.run(() => greet({ data: { name: "Asha" } }));
  expect(before).toMatch(/^Hello Asha, \d{4}-/u);
  await local.advance("2 days");
  expect(await asha.run(() => greet({ data: { name: "Asha" } }))).not.toBe(before);
  const page = await asha.fetch("/");
  expect(await page.text()).toContain("https://site.test/");
});
