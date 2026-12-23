import {
  type Answers,
  type PublishedForm,
  type Question,
  type SubmitInput,
  type SubmitResult,
  projectForm,
} from "@pakshi/forms";

import type { Locale } from "./locale";

/** The values a field would post. A ticked checkbox has one, and an empty field has none. */
export type Entry = readonly string[];

export interface Enquiry {
  form: PublishedForm;
  /** Includes answers to questions that are hidden for now. */
  entries: ReadonlyMap<string, Entry>;
  /** Every step before this one is valid. */
  step: number;
  problems: ReadonlyMap<string, string>;
  submission:
    | { status: "idle" | "sending" }
    | { status: "retry"; attempt: SubmitInput }
    | SubmitResult;
}

export function startEnquiry(form: PublishedForm): Enquiry {
  return {
    form,
    entries: new Map(),
    step: 0,
    problems: new Map(),
    submission: { status: "idle" },
  };
}

function readEntry(question: Question, entry: Entry = []): Answers[string] | undefined {
  const [value = ""] = entry;
  switch (question.control) {
    case "checkbox":
      return entry.length > 0;
    case "multiChoice": {
      const chosen = question.options.filter((option) => entry.includes(option));
      return chosen.length > 0 ? chosen : undefined;
    }
    case "choice":
      return value || undefined;
    case "textarea":
      return value.trim() ? value : undefined;
    case "integer":
    case "number": {
      if (!value) return undefined;
      const number = Number(value);
      return Number.isFinite(number) ? number : value;
    }
    default:
      return value.trim() || undefined;
  }
}

export function formLocale(form: PublishedForm, locale: Locale) {
  return form.locales?.includes(locale) ? locale : undefined;
}

/** The steps, answers and errors the visitor can see. */
export function projectEnquiry({ form, entries }: Enquiry, locale?: Locale) {
  const answers = Object.fromEntries(
    form.questions.flatMap((question) => {
      const answer = readEntry(question, entries.get(question.id));
      return answer === undefined ? [] : [[question.id, answer]];
    }),
  );
  const projection = projectForm(form.questions, answers, locale);
  return { ...projection, errors: new Map(Object.entries(projection.errors)) };
}

export function answerQuestion(enquiry: Enquiry, id: string, entry: Entry): Enquiry {
  const problems = new Map(enquiry.problems);
  problems.delete(id);
  return { ...enquiry, entries: new Map(enquiry.entries).set(id, entry), problems };
}

const picked = new Set<Question["control"]>(["checkbox", "choice", "multiChoice"]);
const limits = new Set(["min", "max", "maxLength"]);

/** Limits don't rule an answer out, so the visitor can shorten a long message instead of retyping it. */
function stillFits(question: Question, entry: Entry, before: Question) {
  // Picked values mean nothing to another control, and the visitor may only have seen their labels.
  if (
    question.control !== before.control &&
    (picked.has(question.control) || picked.has(before.control))
  ) {
    return false;
  }
  const answer = readEntry(question, entry);
  if (answer === undefined) return false;
  const { errors } = projectForm([{ ...question, showWhen: undefined }], { [question.id]: answer });
  const [error] = Object.values(errors);
  return error === undefined || limits.has(error);
}

function moveToNewQuestions(enquiry: Enquiry, form: PublishedForm): Enquiry {
  const asked = new Map(enquiry.form.questions.map((question) => [question.id, question]));
  const entries = new Map<string, Entry>();
  for (const question of form.questions) {
    const before = asked.get(question.id);
    const entry = enquiry.entries.get(question.id);
    if (before && entry && stillFits(question, entry, before)) entries.set(question.id, entry);
  }
  const moved = { ...enquiry, form, entries };
  const { steps, errors } = projectEnquiry(moved);
  const needsReview = steps.findIndex((step) =>
    step.questions.some(
      ({ id }) =>
        errors.has(id) ||
        JSON.stringify(asked.get(id)) !==
          JSON.stringify(form.questions.find((question) => question.id === id)),
    ),
  );
  return {
    ...moved,
    step: needsReview < 0 ? Math.max(steps.length - 1, 0) : needsReview,
    problems: new Map([...errors].filter(([id]) => entries.has(id))),
  };
}

export function settleEnquiry(enquiry: Enquiry, result: SubmitResult): Enquiry {
  switch (result.status) {
    case "accepted":
      return { ...startEnquiry(enquiry.form), submission: result };
    case "changed":
      return { ...moveToNewQuestions(enquiry, result.form), submission: result };
    case "invalid": {
      const problems = new Map(Object.entries(result.errors));
      const step = projectEnquiry(enquiry).steps.findIndex(({ questions }) =>
        questions.some(({ id }) => problems.has(id)),
      );
      return {
        ...enquiry,
        problems,
        step: step < 0 ? enquiry.step : step,
        submission: result,
      };
    }
    default:
      return { ...enquiry, submission: result };
  }
}

/** Each call starts a new attempt. Retry the same attempt after a lost reply. */
export function newAttempt(
  { revision }: PublishedForm,
  answers: Answers,
  locale?: Locale,
): SubmitInput {
  return {
    revision,
    idempotencyKey: crypto.randomUUID(),
    answers,
    ...(locale && { locale }),
  };
}

export async function sendEnquiry(attempt: SubmitInput): Promise<SubmitResult> {
  const guest = await fetch("/api/guest", { method: "POST" });
  if (!guest.ok) throw new Error("Guest unavailable");
  const response = await fetch("/api/group-enquiry", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(attempt),
  });
  if (!response.ok) throw new Error("Enquiry unavailable");
  return response.json();
}
