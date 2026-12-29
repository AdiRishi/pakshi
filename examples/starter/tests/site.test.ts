import { startTestSite } from "pakshi/testing";
import { afterAll, expect, it } from "vitest";

import { site } from "../src/site";

const local = await startTestSite(site);
afterAll(() => local.stop());

it("replaces the welcome heading when staff publish the home page", async () => {
  const visitor = await local.visitor();
  const headline = async () => {
    const page = await visitor.fetch("/");
    expect(page.status).toBe(200);
    return /<h1\b[^>]*>([^<]+)<\/h1>/.exec(await page.text())?.[1];
  };

  expect(await headline()).toBe("Welcome");
  await local.publish("home", { headline: "Open on Sunday" });
  expect(await headline()).toBe("Open on Sunday");
});
