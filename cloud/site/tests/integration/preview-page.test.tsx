import { expect, it } from "vitest";

import { publishPreview } from "../../src/pages/site";
import { invite, local } from "../cloud";
import { draw } from "../draw";

it("offers every open review of a site before its launch, and says what came online after one", async () => {
  const { visitor, params, ask, upload } = await invite("preview-board");
  const review = async (page: "one" | "two") => {
    const payload = { build: await upload(page) };
    return ask((cloud) => cloud.project.preview({ params, payload }));
  };
  const first = await review("one");
  const second = await review("two");
  const before = await draw(visitor, `/sites/${params.project}`);
  expect(before.text).toContain("Not online yet");
  for (const { address, build } of [first, second]) {
    expect(before.html).toContain(`href="${address}"`);
    expect(before.text).toContain(`Build ${build.slice(0, 8)}`);
  }
  expect(before.text.match(/Publish this build/gu)).toHaveLength(2);

  await visitor.run(() => publishPreview({ name: params.project, id: first.id, replaces: null }));
  await local.advance("0 minutes");
  const after = await draw(visitor, `/sites/${params.project}`);
  expect(after.text).toMatch(
    new RegExp(`Build ${first.build.slice(0, 8)} Made [^.]+\\. Ends [^.]+\\. Online now`, "u"),
  );
  expect(after.text).toContain("put release 1 online after this preview was made");
  expect(after.text.match(/Publish this build/gu)).toHaveLength(1);
});
