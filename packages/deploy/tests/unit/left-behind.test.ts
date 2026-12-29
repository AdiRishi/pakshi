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

it("distinguishes an unavailable assessment from a release with no lost values", () => {
  expect(describeLeftBehind(null)).toContain("git diff");
  expect(describeLeftBehind({ values: [], remarks: [], keptUntil: 0 })).toBeNull();
});

it("keeps the Runtime's advice beside counts and the UTC expiry date for removed fields", () => {
  const warning = describeLeftBehind({
    values: [
      { place: "articles.title", entries: 1, isInside: false },
      { place: "articles.paragraphs.link", entries: 3, isInside: true },
    ],
    remarks: ["The default language changes."],
    keptUntil: Date.UTC(2027, 0, 31, 23, 59),
  });
  expect(warning).toContain("The default language changes.");
  expect(warning).toMatch(/articles\.title.*1 entry/u);
  expect(warning).toMatch(/articles\.paragraphs\.link.*3 entries.*nested/u);
  expect(warning).toContain("31 January 2027");
  expect(warning).toContain("npx pakshi rollback");
});
