import { expect, it } from "vitest";

import { withOwnLabels } from "../../src/index.ts";

const list = (label: string) => ({ made: "records", label, fields: {} }) as const;

it("qualifies only conflicting extension labels in Studio", () => {
  const collections = withOwnLabels({
    notes: list("Notes"),
    letters: list("Letters"),
    "pakshi-music/notes": list("notes"),
    "dance/steps": list("Lines"),
    "dance/rows": list("Lines"),
  });
  expect(collections).toMatchObject({
    notes: { label: "Notes" },
    letters: { label: "Letters" },
    "pakshi-music/notes": { label: "notes (Pakshi music)" },
    "dance/steps": { label: "Lines (Dance, Steps)" },
    "dance/rows": { label: "Lines (Dance, Rows)" },
  });
});
