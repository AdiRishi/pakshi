import {
  fileTypes,
  localizeQuestion,
  maxFileBytes,
  projectForm,
  validateQuestions,
  type Answers,
  type FormSummary,
  type Question,
  type StaffClient,
} from "@pakshi/staff";

export async function previewChoices(staff: StaffClient, form: FormSummary) {
  const draft = await staff.draft(form.id);
  const answers: Answers = {};
  for (const question of draft.questions) {
    if (question.control !== "multiChoice") continue;
    question.options.push("mon");
    question.translations ??= {};
    question.translations.fr = { optionLabels: { mon: "Lundi" } };
    answers[question.id] = ["mon"];
  }
  const problems = validateQuestions(form, draft.questions);
  if (problems.size) return problems;
  const preview = projectForm(draft.questions, answers, "fr");
  const first: Question[] | undefined = preview.steps[0]?.questions;
  return first;
}

export const waiver: Question = {
  id: "waiver",
  control: "file",
  label: "Signed waiver",
  accept: [...fileTypes],
  maxBytes: maxFileBytes,
};

export async function reviewSubmission(staff: StaffClient, receipt: string) {
  const { questions, answers, locale, attachments } = await staff.open(receipt);
  return questions.map((question) => ({
    label: localizeQuestion(question, locale).label,
    answer: Object.hasOwn(attachments, question.id)
      ? staff.attachmentUrl(receipt, question.id)
      : answers[question.id],
  }));
}
