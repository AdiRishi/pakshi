import { expect, it } from "vitest";

import { describeLeftBehind } from "../../src/index.ts";

it("warns about permanent deletion even when only nested fields were removed", () => {
  const warning = describeLeftBehind({
    values: [{ place: "pages.sections.note", entries: 2, isInside: true }],
    remarks: [],
    keptUntil: Date.UTC(2027, 0, 31),
  });

  expect(warning).toContain("pages.sections.note");
  expect(warning).toContain("30-day rollback window");
  expect(warning).toContain("31 January 2027");
  expect(warning).toContain("no supported release");
  expect(warning).toContain("permanently deletes");
  expect(warning).toContain("overwrite");
});
