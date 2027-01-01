import { content, defineSite, field } from "pakshi";
import { startTestSite } from "pakshi/testing";
import { afterAll, expect, it } from "vitest";

const site = defineSite({
  name: "A choir",
  timeZone: "Europe/London",
  languages: ["en-GB"],
  data: { songs: content({ fields: { title: field.text(), about: field.text() } }) },
  search: { songs: { title: "fullText", about: "fullText" } },
});
const local = await startTestSite(site);
afterAll(() => local.stop());

it("filters published search results by the selected collection fields", async () => {
  await local.publish("songs", { title: "Evening", about: "A lullaby from Wales" });
  await local.publish("songs", { title: "Morning", about: "A lullaby from Kent" });
  const visitor = await local.visitor();
  const found = await visitor.run(() =>
    site.search.find("lullaby", { mode: "fullText", in: ["songs"], where: { title: "Evening" } }),
  );
  expect(found).toMatchObject([{ entry: { title: "Evening" }, passage: { field: "about" } }]);
});
