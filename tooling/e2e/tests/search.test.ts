import { content, defineSite, field } from "pakshi";
import { startTestSite } from "pakshi/testing";
import { afterAll, expect, it } from "vitest";

const site = defineSite({
  name: "A choir",
  timeZone: "Europe/London",
  languages: ["en-GB"],
  data: { songs: content({ fields: { title: field.text(), about: field.text() } }) },
  search: { songs: ["title", "about"] },
});
const local = await startTestSite(site);
afterAll(() => local.stop());

it("finds what staff have published", async () => {
  await local.publish("songs", { title: "Evening", about: "A lullaby from Wales" });
  await local.publish("songs", { title: "Morning", about: "A march for the whole village" });
  const visitor = await local.visitor();
  const found = await visitor.run(() => site.search.find("lullaby"));
  expect(found).toMatchObject([{ entry: { title: "Evening" }, passage: { field: "about" } }]);
});
