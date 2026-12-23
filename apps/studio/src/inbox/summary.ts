import type { FormSummary, InboxItem } from "@pakshi/staff";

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
    .toSorted(([a], [b]) => (order.get(a) ?? order.size) - (order.get(b) ?? order.size))
    .map(([id, answer]) => {
      const control = questions.find((question) => question.id === id)?.control;
      return formatAnswer(answer, control, locale, "medium");
    })
    .filter((text) => text.trim());
  const title = contactOf(item.answers) ?? texts[0] ?? item.receipt;
  return { title, rest: texts.filter((text) => text !== title) };
}
