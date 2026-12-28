import { expect, it } from "vitest";

import { find } from "../../src/find";
import { local } from "../local";

it("finds a story by words in the body and removes the old passage after republication", async () => {
  const { id } = await local.publish("stories", {
    title: "Night sailing",
    body: "The lighthouse is closed.",
  });
  const reader = await local.visitor();
  const search = () => reader.run(() => find({ words: "lighthouse" }));
  expect(await search()).toMatchObject([{ id, excerpt: expect.stringContaining("lighthouse") }]);
  await local.publish("stories", { body: "The pier is closed." }, { id });
  expect(await search()).toEqual([]);
});
