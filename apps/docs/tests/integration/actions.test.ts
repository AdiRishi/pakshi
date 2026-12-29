import { expect, it } from "vitest";

import { books, save } from "../../src/shelf";
import { local } from "../local";

it("keeps one copy of a book after a reader submits the same title with extra spaces", async () => {
  const reader = await local.visitor({ email: "jo@example.com" });
  await reader.run(() => save({ title: "Dune" }));
  expect(await reader.run(() => save({ title: " Dune " }))).toMatchObject({ code: "duplicate" });
  expect(await reader.run(() => books())).toMatchObject([{ title: "Dune" }]);
});
