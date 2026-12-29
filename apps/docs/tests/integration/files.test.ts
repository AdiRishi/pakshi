import { expect, it } from "vitest";

import { mine, upload } from "../../src/papers";
import { local } from "../local";

it("lets the uploader reopen a PDF but denies another signed-in reader with its URL", async () => {
  const owner = await local.visitor({ email: "jo@example.com" });
  const other = await local.visitor({ email: "ada@example.com" });
  const copy = new File(["Membership form"], "form.pdf", { type: "application/pdf" });
  await owner.run(() => upload({ copy }));
  const [paper] = await owner.run(() => mine());
  expect.assert(paper);
  expect(await (await owner.fetch(paper.copy.url)).text()).toBe("Membership form");
  expect(await other.run(() => mine())).toEqual([]);
  expect((await other.fetch(paper.copy.url)).ok).toBe(false);
});
