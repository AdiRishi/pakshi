import type { FormSummary, Question } from "@pakshi/staff";
import { describe, expect, it } from "vitest";

import {
  blocksSaving,
  changesBetween,
  editable,
  findProblems,
  missingQuestions,
  suggestId,
} from "../../../src/forms/questions.ts";

const email: Question = { id: "email", control: "text", label: "Contact email", required: true };
const places: Question = {
  id: "places",
  control: "integer",
  label: "How many places?",
  min: 1,
  required: true,
};
const time: Question = {
  id: "timeOfDay",
  control: "choice",
  label: "When would you like to start?",
  options: ["Morning", "Afternoon"],
};

const form: Pick<FormSummary, "controls" | "required"> = {
  controls: ["text", "integer", "choice"],
  required: { email: "text", places: "integer" },
};

function problemsOf(...questions: Question[]) {
  const items = editable(questions);
  const problems = findProblems(form, items);
  return {
    kinds: items.map(({ key }) => (problems.get(key) ?? []).map(({ kind }) => kind)),
    savable: !blocksSaving(problems),
  };
}

describe("changes the reviewer sees before publishing", () => {
  it("reports what each question gained, lost or changed", () => {
    const relabelled = { ...places, label: "Group size", max: 40 };
    const optional = { ...time, required: false, options: ["Morning", "Evening"] };
    const notes: Question = { id: "notes", control: "text", label: "Notes" };

    expect(changesBetween([email, places, time], [relabelled, optional, notes])).toEqual([
      {
        kind: "edited",
        id: "places",
        label: "Group size",
        details: [
          { kind: "label", from: "How many places?" },
          { kind: "limits", from: places, to: relabelled },
        ],
      },
      {
        kind: "edited",
        id: "timeOfDay",
        label: "When would you like to start?",
        details: [{ kind: "options", from: time, to: optional }],
      },
      { kind: "added", id: "notes", label: "Notes" },
      { kind: "removed", id: "email", label: "Contact email" },
    ]);
  });

  it("reports a new order only when questions kept in the form swap places", () => {
    expect(changesBetween([email, places], [places, email])).toEqual([{ kind: "reordered" }]);
    expect(changesBetween([email, places, time], [email, time])).toEqual([
      { kind: "removed", id: "places", label: "How many places?" },
    ]);
  });
});

describe("problems", () => {
  it("accepts a form that satisfies the site's code", () => {
    expect(problemsOf(email, places, time)).toEqual({ kinds: [[], [], []], savable: true });
  });

  it("stops a form that would break the site from being published, but keeps it as a draft", () => {
    const { required: _required, ...optionalEmail } = email;
    const date: Question = { id: "day", control: "date", label: "Which day?" };
    const backwards = { ...places, min: 10, max: 2 };
    const repeated = { ...time, options: ["Morning", "Morning "] };

    expect(problemsOf(optionalEmail, backwards, repeated, date)).toEqual({
      kinds: [["contract"], ["range"], ["duplicateOption"], ["control"]],
      savable: true,
    });
  });

  it("stops a draft the server cannot store from being saved", () => {
    expect(problemsOf({ ...email, label: " " })).toEqual({ kinds: [["label"]], savable: false });
    expect(problemsOf({ ...email, maxLength: 0 })).toEqual({
      kinds: [["maxLength"]],
      savable: false,
    });
    expect(problemsOf({ ...time, options: ["Morning", ""] })).toEqual({
      kinds: [["blankOption"]],
      savable: false,
    });
  });

  it("flags both questions that share an ID", () => {
    expect(problemsOf(time, { ...time, label: "Again" }).kinds).toEqual([
      ["duplicateId"],
      ["duplicateId"],
    ]);
  });

  it("names the questions the site needs and the form lacks", () => {
    expect(missingQuestions(form, editable([email]))).toEqual([
      { id: "places", control: "integer" },
    ]);
  });
});

describe("suggested question IDs", () => {
  it.each([
    ["When would you like to start?", "whenWouldYouLike"],
    ["Où préférez-vous commencer ?", "ouPreferezVousCommencer"],
    ["2nd choice", "question2ndChoice"],
    ["お名前", "question"],
  ])("turns %j into an identifier site code can use", (label, id) => {
    expect(suggestId(label, new Set())).toBe(id);
  });

  it("avoids IDs the form already uses", () => {
    expect(suggestId("Notes", new Set(["notes", "notes2"]))).toBe("notes3");
  });
});
