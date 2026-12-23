import { localizeQuestion, type FormSummary, type InboxItem } from "@pakshi/staff";

import { formatAnswer, isEmail } from "../format.ts";

export function contactOf(answers: InboxItem["answers"]) {
  if (Object.hasOwn(answers, "email")) {
    const contact = String(answers.email).trim();
    return isEmail(contact) ? contact : undefined;
  }
  const candidates = new Set(Object.values(answers).map(String).filter(isEmail));
  if (candidates.size === 1) return candidates.values().next().value;
}

export function summarize(item: InboxItem, form: FormSummary | undefined, locale: string) {
  const questions = form?.revision === item.revision ? form.questions : [];
  const order = new Map(questions.map(({ id }, index) => [id, index]));
  const texts = Object.entries(item.answers)
    // "Yes" says nothing without its question.
    .filter(([, answer]) => answer !== true && answer !== false)
    .toSorted(([a], [b]) => (order.get(a) ?? order.size) - (order.get(b) ?? order.size))
    .map(([id, answer]) => {
      const question = questions.find((candidate) => candidate.id === id);
      const asked = question && localizeQuestion(question, item.locale);
      return formatAnswer(answer, asked, locale, "medium");
    })
    .filter((text) => text.trim());
  const title = contactOf(item.answers) ?? texts[0] ?? item.receipt;
  return { title, rest: texts.filter((text) => text !== title) };
}
