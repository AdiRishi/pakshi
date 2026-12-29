import { expect, it } from "vitest";

import { headlines } from "../../src/articles";
import { site } from "../../src/site";
import { local } from "../local";

it("leaves Monday's bulletin in drafts while readers see the published news", async () => {
  await local.publish("articles", { title: "Race results", story: "The harbour team won." });
  await local.advance("7 days");
  const reader = await local.visitor();
  expect(
    await reader.run(() => site.system.data.articles.drafts.get({ key: "bulletin:2027-04-26" })),
  ).toMatchObject({ title: expect.stringContaining("2027-04-26") });
  expect(await reader.run(() => headlines())).toMatchObject([{ title: "Race results" }]);
});
