import { startTestSite } from "pakshi/testing";
import { afterAll, expect, it } from "vitest";

import { site } from "../src/site";

const local = await startTestSite(site);
afterAll(() => local.stop());

it("shows the headline that staff publish", async () => {
  await local.publish("home", { headline: "Open on Sunday" });
  const visitor = await local.visitor();
  const page = await visitor.fetch("/");
  expect(await page.text()).toContain("<h1>Open on Sunday</h1>");
});
