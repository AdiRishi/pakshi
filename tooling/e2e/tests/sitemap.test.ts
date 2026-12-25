import { content, defineSite, field } from "pakshi";
import { startTestSite } from "pakshi/testing";
import { afterAll, expect, it } from "vitest";

const site = defineSite({
  name: "A garden",
  timeZone: "Europe/London",
  languages: ["en-GB"],
  data: {
    plants: content({
      path: "/plants/$slug",
      fields: { name: field.text(), slug: field.slug({ from: "name" }) },
    }),
  },
});
const local = await startTestSite(site);
afterAll(() => local.stop());

it("tells search engines where the pages are, without anything in the site's code", async () => {
  await local.publish("plants", { name: "Sweet pea" });
  const crawler = await local.visitor();
  const robots = await (await crawler.fetch("/robots.txt")).text();
  expect(robots).toContain("Sitemap: https://site.test/sitemap.xml");
  const sitemap = await crawler.fetch("/sitemap.xml");
  expect(sitemap.headers.get("Content-Type")).toContain("xml");
  expect(await sitemap.text()).toContain("<loc>https://site.test/plants/sweet-pea</loc>");
});
