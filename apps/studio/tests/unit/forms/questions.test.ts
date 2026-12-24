import type { FormSummary, Question } from "@pakshi/staff";
import { describe, expect, it } from "vitest";

import { blocksSaving, findProblems, missingQuestions } from "../../../src/forms/problems.ts";
import { changesBetween, sameQuestions } from "../../../src/forms/questions.ts";
import {
  isQuestion,
  rewordChoice,
  suggestId,
  toQuestions,
  toRows,
  untranslated,
  type QuestionRow,
  type Row,
} from "../../../src/forms/rows.ts";

const email: Question = { id: "email", control: "email", label: "Contact email", required: true };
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
  translations: {
    fr: {
      label: "Quand voulez-vous partir ?",
      optionLabels: { Morning: "Matin", Afternoon: "Après-midi" },
    },
  },
};
const breakfast: Question = {
  id: "breakfast",
  control: "checkbox",
  label: "Add breakfast",
  help: "Served at the café.",
  step: "Extras",
  showWhen: { question: "timeOfDay", equals: "Morning" },
  translations: { fr: { label: "Ajouter un petit-déjeuner", step: "Options" } },
};

const waiver: Question = {
  id: "waiver",
  control: "file",
  label: "Signed waiver",
  accept: ["application/pdf"],
  maxBytes: 2 * 1024 * 1024,
};

const form: Omit<FormSummary, "id" | "revision" | "notification" | "webhook"> = {
  controls: ["text", "email", "integer", "number", "choice", "multiChoice", "checkbox", "file"],
  required: { email: "email", places: "integer" },
  features: ["steps", "conditions"],
  locales: ["en", "fr"],
  questions: [email, places, time, breakfast],
};

function replace(rows: readonly Row[], id: string, change: (row: QuestionRow) => Row) {
  return rows.map((row) => (row.kind === "question" && row.id === id ? change(row) : row));
}

function without(rows: readonly Row[], id: string) {
  return rows.filter((row) => row.kind === "step" || row.id !== id);
}

function problemsOf(rows: readonly Row[], contract = form) {
  const problems = findProblems(contract, rows);
  const kinds = Object.fromEntries(
    rows.flatMap((row) => {
      const found = problems.get(row.key)?.map(({ kind }) => kind);
      return found ? [[row.kind === "question" ? row.id : "step", found]] : [];
    }),
  );
  return { kinds, savable: !blocksSaving(problems) };
}

describe("editing a stored form", () => {
  it("loses nothing when nobody changes anything", () => {
    const questions = [...form.questions, waiver];
    const stored = toQuestions(toRows(questions, form), form);
    expect(sameQuestions(stored, questions)).toBe(true);
    expect(changesBetween(questions, stored)).toEqual([]);
  });

  it("preserves translated help without default help and choices named after object properties", () => {
    const question: Question = {
      id: "constructor",
      control: "choice",
      label: "Topic",
      options: ["constructor", "other"],
      optionLabels: { other: "Something else" },
      translations: { fr: { help: "Choisissez un sujet", optionLabels: { other: "Autre" } } },
    };
    const rows = toRows([question], form);
    expect(sameQuestions(toQuestions(rows, form), [question])).toBe(true);
    const edited = replace(rows, "constructor", (row) => ({ ...row, required: true }));
    expect(toQuestions(edited, form)).toMatchObject([{ ...question, required: true }]);
  });

  it("keeps the value, translation and condition of a live choice when its words change", () => {
    const rows = replace(toRows(form.questions, form), "timeOfDay", (row) => ({
      ...row,
      choices: row.choices.map((choice) =>
        choice.value === "Morning"
          ? rewordChoice(row.choices, choice, "Early morning", "en")
          : choice,
      ),
    }));
    const [, , edited, dependent] = toQuestions(rows, form);
    expect(edited).toMatchObject({
      options: ["Morning", "Afternoon"],
      optionLabels: { Morning: "Early morning" },
      translations: { fr: { optionLabels: { Morning: "Matin" } } },
    });
    expect(dependent?.showWhen).toEqual({ question: "timeOfDay", equals: "Morning" });
    expect(problemsOf(rows).kinds).toEqual({});
  });

  it("carries a condition along when an unpublished question and its choice are renamed", () => {
    const unpublished = { ...form, questions: [email, places] };
    const rows = replace(toRows(form.questions, unpublished), "timeOfDay", (row) => ({
      ...row,
      id: "start",
      choices: row.choices.map((choice) =>
        choice.value === "Morning" ? rewordChoice(row.choices, choice, "Sunrise", "en") : choice,
      ),
    }));
    expect(toQuestions(rows, unpublished).at(-1)?.showWhen).toEqual({
      question: "start",
      equals: "Sunrise",
    });
  });

  it("gives a reused word its own value while an earlier choice still stores it", () => {
    const [row] = toRows([time], form).filter(isQuestion);
    const [morning, afternoon] = row?.choices ?? [];
    if (!morning || !afternoon) throw new Error("The question has two choices.");
    const renamed = [rewordChoice([morning, afternoon], morning, "Sunrise", "en"), afternoon];
    const added = { key: "new", value: "", fixed: false, label: {} };
    expect(rewordChoice(renamed, added, "Morning", "en").value).toBe("Morning2");
  });

  it("starts a step at whichever question follows its heading", () => {
    const rows = toRows(form.questions, form);
    const heading = rows.find(({ kind }) => kind === "step");
    if (!heading) throw new Error("The form has a step.");
    const moved = [heading, ...rows.filter((row) => row !== heading)];
    expect(
      toQuestions(moved, form).map(({ id, step, translations }) => [
        id,
        step,
        translations?.fr?.step,
      ]),
    ).toEqual([
      ["email", "Extras", "Options"],
      ["places", undefined, undefined],
      ["timeOfDay", undefined, undefined],
      ["breakfast", undefined, undefined],
    ]);
  });

  it("counts the texts a French visitor would still read in English", () => {
    const rows = toRows(form.questions, form);
    expect(rows.map((row) => untranslated(row, "fr", "en"))).toEqual([1, 1, 0, 0, 1]);
  });
});

describe("changes the reviewer sees before publishing", () => {
  it("reports the new text, limits, conditions and translations of each question", () => {
    const relabelled = { ...places, label: "Group size", max: 40 };
    const { showWhen: _always, ...always } = breakfast;
    const translated: Question = { ...always, translations: { fr: { label: "Petit-déjeuner" } } };
    const notes: Question = { id: "notes", control: "text", label: "Notes", help: "Anything else" };

    expect(
      changesBetween([email, places, time, breakfast], [relabelled, time, translated, notes]),
    ).toEqual([
      {
        kind: "edited",
        id: "places",
        label: "Group size",
        details: [
          { kind: "label", from: "How many places?", to: "Group size" },
          { kind: "limits", from: places, to: relabelled },
        ],
      },
      {
        kind: "edited",
        id: "breakfast",
        label: "Add breakfast",
        details: [
          {
            kind: "condition",
            from: { question: "When would you like to start?", answer: "Morning" },
            to: undefined,
          },
          {
            kind: "label",
            locale: "fr",
            from: "Ajouter un petit-déjeuner",
            to: "Petit-déjeuner",
          },
          { kind: "step", locale: "fr", from: "Options", to: "" },
        ],
      },
      {
        kind: "added",
        id: "notes",
        label: "Notes",
        details: [
          { kind: "control", from: undefined, to: "text" },
          { kind: "help", from: "", to: "Anything else" },
        ],
      },
      { kind: "removed", id: "email", label: "Contact email" },
    ]);
  });

  it("reports a wider file limit but not the order its types are stored in", () => {
    const scans: Question = { ...waiver, accept: ["image/png", "application/pdf"] };
    const reordered: Question = { ...waiver, accept: ["application/pdf", "image/png"] };
    const larger: Question = { ...waiver, maxBytes: 8 * 1024 * 1024 };
    expect(changesBetween([scans], [reordered])).toEqual([]);
    for (const next of [scans, larger]) {
      expect(changesBetween([waiver], [next])).toEqual([
        {
          kind: "edited",
          id: "waiver",
          label: "Signed waiver",
          details: [{ kind: "limits", from: waiver, to: next }],
        },
      ]);
    }
  });

  it("reports a new order only when questions kept in the form swap places", () => {
    expect(changesBetween([email, places], [places, email])).toEqual([{ kind: "reordered" }]);
    expect(changesBetween([email, places, time], [email, time])).toEqual([
      { kind: "removed", id: "places", label: "How many places?" },
    ]);
  });

  it("points out stored values that change behind the same words", () => {
    const recoded: Question = {
      ...time,
      options: ["am", "Afternoon"],
      optionLabels: { am: "Morning" },
      translations: {
        fr: {
          label: "Quand voulez-vous partir ?",
          optionLabels: { am: "Matin", Afternoon: "Après-midi" },
        },
      },
    };
    expect(changesBetween([time], [recoded])).toEqual([
      { kind: "edited", id: "timeOfDay", label: time.label, details: [{ kind: "values" }] },
    ]);
  });
});

describe("problems", () => {
  it("accepts a form that satisfies the site's code", () => {
    expect(problemsOf(toRows(form.questions, form))).toEqual({ kinds: {}, savable: true });
  });

  it("stops a form that would break the site from being published, but keeps it as a draft", () => {
    const { required: _required, ...optionalEmail } = email;
    const date: Question = { id: "day", control: "date", label: "Which day?" };
    const backwards = { ...places, min: 10, max: 2 };
    const repeated = { ...time, options: ["Morning", "Morning "] };

    expect(problemsOf(toRows([optionalEmail, backwards, repeated, date], form))).toEqual({
      kinds: {
        email: ["contract"],
        places: ["range"],
        timeOfDay: ["duplicateOption"],
        day: ["control"],
      },
      savable: true,
    });
  });

  it("stops a file question that accepts nothing from being published", () => {
    expect(problemsOf(toRows([{ ...waiver, accept: [] }], form))).toEqual({
      kinds: { waiver: ["fileTypes"] },
      savable: true,
    });
  });

  it("stops a draft the server cannot store from being saved", () => {
    const refused = (question: Question) => problemsOf(toRows([question], form));
    expect(refused({ ...time, label: " " })).toEqual({
      kinds: { timeOfDay: ["label"] },
      savable: false,
    });
    expect(refused({ ...time, control: "text", maxLength: 0 })).toEqual({
      kinds: { timeOfDay: ["maxLength"] },
      savable: false,
    });
    expect(refused({ ...time, options: ["Morning", ""] })).toEqual({
      kinds: { timeOfDay: ["blankOption"] },
      savable: false,
    });
  });

  it("flags a condition whose question was removed, moved below it or changed type", () => {
    const rows = toRows(form.questions, form);
    expect(problemsOf(without(rows, "timeOfDay"))).toEqual({
      kinds: { breakfast: ["conditionLost"] },
      savable: false,
    });
    expect(problemsOf([...without(rows, "timeOfDay"), ...toRows([time], form)]).kinds).toEqual({
      breakfast: ["conditionLost"],
    });
    const parent = rows.filter(isQuestion).find(({ id }) => id === "timeOfDay");
    if (!parent) throw new Error("The form asks for a time.");
    expect(problemsOf([...without(rows, "timeOfDay"), parent])).toEqual({
      kinds: { breakfast: ["conditionLater"] },
      savable: true,
    });
    const retyped = replace(rows, "timeOfDay", (row) => ({ ...row, control: "text" }));
    expect(problemsOf(retyped).kinds).toEqual({ breakfast: ["conditionLost"] });
  });

  it("never lets a condition hide an answer the site's code needs", () => {
    const hidden: Question = { ...places, showWhen: { question: "timeOfDay", equals: "Morning" } };
    expect(problemsOf(toRows([email, time, hidden], form)).kinds).toEqual({
      places: ["conditionNeeded"],
    });
  });

  it("flags a step that has no questions", () => {
    const rows = without(toRows(form.questions, form), "breakfast");
    expect(problemsOf(rows)).toEqual({ kinds: { step: ["stepEmpty"] }, savable: false });
  });

  it("flags steps and conditions that a release no longer supports", () => {
    const { features: _features, ...older } = form;
    expect(problemsOf(toRows(form.questions, form), older).kinds).toEqual({
      step: ["stepUnsupported"],
      breakfast: ["conditionUnsupported"],
    });
  });

  it("flags both questions that share an ID", () => {
    const rows = toRows([time, { ...time, label: "Again" }], form);
    expect(rows.map(({ key }) => findProblems(form, rows).get(key))).toEqual([
      [{ kind: "duplicateId" }],
      [{ kind: "duplicateId" }],
    ]);
  });

  it("names the questions the site needs and the form lacks", () => {
    expect(missingQuestions(form, toRows([email], form))).toEqual([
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
