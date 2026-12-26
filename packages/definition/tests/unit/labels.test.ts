import { withOwnLabels } from "@repo/definition";
import { expect, it } from "vitest";

const list = (label: string) => ({ made: "records", label, fields: {} }) as const;

it("tells lists apart that have the same name", () => {
  const collections = withOwnLabels({
    notes: list("Notes"),
    letters: list("Letters"),
    "pakshi-music/notes": list("Notes"),
    lessonsA: list("Lessons"),
    lessonsB: list("Lessons"),
  });
  expect(Object.values(collections).map(({ label }) => label)).toEqual([
    "Notes",
    "Letters",
    "Notes (Pakshi music)",
    "Lessons (Lessons a)",
    "Lessons (Lessons b)",
  ]);
});
