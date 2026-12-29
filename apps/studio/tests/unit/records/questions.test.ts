import { expect, it } from "vitest";

import { asKind, type Question } from "../../../src/records/questions.ts";

it("keeps the question and its choices when staff allow several answers", () => {
  const question: Question = {
    id: "days",
    field: { kind: "select", label: "When can you come?", options: ["Monday", "Friday"] },
  };
  expect(asKind(question, "several")).toEqual({
    id: "days",
    field: {
      kind: "select",
      label: "When can you come?",
      options: ["Monday", "Friday"],
      many: true,
    },
  });
});
