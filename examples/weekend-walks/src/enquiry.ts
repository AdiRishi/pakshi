import {
  type Answers,
  type PublishedForm,
  type Question,
  type SubmitInput,
  type SubmitResult,
  type UploadResult,
  projectForm,
} from "@pakshi/forms";

import {
  type Attachment,
  type FileQuestion,
  attach,
  continueAsGuest,
  fileProblem,
  isUploaded,
} from "./files";
import type { Locale } from "./locale";

/** The values a field would post. A ticked checkbox has one, a file has its name, and an empty field has none. */
export type Entry = readonly string[];

export interface Enquiry {
  form: PublishedForm;
  /** Includes answers to questions that are hidden for now. */
  entries: ReadonlyMap<string, Entry>;
  /** The files behind the names in `entries`, by question. */
  attachments: ReadonlyMap<string, Attachment>;
  /** Every step before this one is valid. */
  step: number;
  problems: ReadonlyMap<string, string>;
  submission:
    | { status: "idle" | "sending" }
    | { status: "uploading"; filename: string; progress: number; upload: AbortController }
    | { status: "retry"; attempt: SubmitInput }
    | SubmitResult;
}

export function startEnquiry(form: PublishedForm): Enquiry {
  return {
    form,
    entries: new Map(),
    attachments: new Map(),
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
export function projectEnquiry({ form, entries, attachments }: Enquiry, locale?: Locale) {
  const answers = Object.fromEntries(
    form.questions.flatMap((question) => {
      const answer = readEntry(question, entries.get(question.id));
      return answer === undefined ? [] : [[question.id, answer]];
    }),
  );
  const projection = projectForm(form.questions, answers, locale);
  const errors = new Map(Object.entries(projection.errors));
  const questions = projection.steps.flatMap((step) => step.questions);
  const attached = questions.flatMap((question) => {
    const attachment = attachments.get(question.id);
    return question.control === "file" && attachment ? [{ question, attachment }] : [];
  });
  for (const { question, attachment } of attached) {
    const problem = fileProblem(question, attachment);
    if (problem) errors.set(question.id, problem);
  }
  return { ...projection, errors, attached };
}

export function answerQuestion(enquiry: Enquiry, id: string, entry: Entry): Enquiry {
  const problems = new Map(enquiry.problems);
  problems.delete(id);
  return { ...enquiry, entries: new Map(enquiry.entries).set(id, entry), problems };
}

export function chooseFile(
  enquiry: Enquiry,
  question: FileQuestion,
  file: File | undefined,
): Enquiry {
  const attachments = new Map(enquiry.attachments);
  attachments.delete(question.id);
  if (!file) return { ...answerQuestion(enquiry, question.id, []), attachments };
  const attachment = attach(file);
  attachments.set(question.id, attachment);
  const answered = answerQuestion(enquiry, question.id, [attachment.filename]);
  const problem = fileProblem(question, attachment);
  return {
    ...answered,
    attachments,
    problems: problem ? new Map(answered.problems).set(question.id, problem) : answered.problems,
  };
}

/** Files the server doesn't hold yet, or no longer accepts, in every step up to this one. */
export function filesToUpload(enquiry: Enquiry, step: number) {
  const { steps, attached } = projectEnquiry(enquiry);
  const reached = new Set(steps.slice(0, step + 1).flatMap(({ questions }) => questions));
  return attached.filter(
    ({ question, attachment }) =>
      reached.has(question) && !isUploaded(attachment, enquiry.form.revision),
  );
}

export function keepUpload(enquiry: Enquiry, question: string, id: string): Enquiry {
  const attachment = enquiry.attachments.get(question);
  if (!attachment) return enquiry;
  const upload = { id, revision: enquiry.form.revision, at: Date.now() };
  return {
    ...enquiry,
    attachments: new Map(enquiry.attachments).set(question, { ...attachment, upload }),
  };
}

const picked = new Set<Question["control"]>(["checkbox", "choice", "multiChoice", "file"]);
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
  const attachments = new Map([...enquiry.attachments].filter(([id]) => entries.has(id)));
  const moved = { ...enquiry, form, entries, attachments };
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

function showProblems(enquiry: Enquiry, problems: Enquiry["problems"]): Enquiry {
  const step = projectEnquiry(enquiry).steps.findIndex(({ questions }) =>
    questions.some(({ id }) => problems.has(id)),
  );
  return { ...enquiry, problems, step: step < 0 ? enquiry.step : step };
}

const uploadProblems = {
  invalid: "fileRefused",
  limited: "fileLimited",
  forbidden: "fileForbidden",
  lost: "fileUnsent",
};

export function settleFailedUpload(
  enquiry: Enquiry,
  question: string,
  result: Exclude<UploadResult, { status: "uploaded" }> | { status: "lost" },
): Enquiry {
  if (result.status === "changed") return settleEnquiry(enquiry, result);
  const problems = new Map([[question, uploadProblems[result.status]]]);
  return { ...showProblems(enquiry, problems), submission: { status: "idle" } };
}

export function settleEnquiry(enquiry: Enquiry, result: SubmitResult): Enquiry {
  switch (result.status) {
    case "accepted":
      return { ...startEnquiry(enquiry.form), submission: result };
    case "changed":
      return { ...moveToNewQuestions(enquiry, result.form), submission: result };
    case "invalid": {
      const problems = new Map(Object.entries(result.errors));
      const attachments = new Map(enquiry.attachments);
      for (const [id, { file, filename }] of enquiry.attachments) {
        if (!problems.has(id)) continue;
        problems.set(id, "fileExpired");
        attachments.set(id, { file, filename });
      }
      return { ...showProblems({ ...enquiry, attachments }, problems), submission: result };
    }
    default:
      return { ...enquiry, submission: result };
  }
}

/** Each call starts a new attempt. Retry the same attempt after a lost reply. */
export function newAttempt(enquiry: Enquiry, locale?: Locale): SubmitInput {
  const { answers, attached } = projectEnquiry(enquiry);
  const uploads = attached.map(({ question, attachment }) => [question.id, attachment.upload?.id]);
  return {
    revision: enquiry.form.revision,
    idempotencyKey: crypto.randomUUID(),
    answers: { ...answers, ...Object.fromEntries(uploads) },
    ...(locale && { locale }),
  };
}

export async function sendEnquiry(attempt: SubmitInput): Promise<SubmitResult> {
  await continueAsGuest();
  const response = await fetch("/api/group-enquiry", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(attempt),
  });
  if (!response.ok) throw new Error("Enquiry unavailable");
  return response.json();
}
