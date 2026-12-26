import { expect, it } from "vitest";

import { withOwnLabels } from "../../src/index.ts";

const list = (label: string) => ({ made: "records", label, fields: {} }) as const;

it("tells the lists of extensions apart from others with the same name", () => {
  const collections = withOwnLabels({
    notes: list("Notes"),
    letters: list("Letters"),
    "pakshi-music/notes": list("notes"),
    "dance/steps": list("Lines"),
    "dance/rows": list("Lines"),
  });
  expect(Object.values(collections).map(({ label }) => label)).toEqual([
    "Notes",
    "Letters",
    "notes (Pakshi music)",
    "Lines (Dance, Steps)",
    "Lines (Dance, Rows)",
  ]);
});
