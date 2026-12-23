import type { Control, Question } from "@pakshi/staff";
import type { TFunction } from "i18next";
import {
  AlignLeft,
  Calendar,
  CircleDot,
  Hash,
  Link2,
  ListChecks,
  Mail,
  DecimalsArrowRight,
  Phone,
  SquareCheck,
  Type,
  type LucideIcon,
} from "lucide-react";

import { optionLabel } from "../format.ts";
import type { ShownWhen } from "./questions.ts";

export const controlIcons: Record<Control, LucideIcon> = {
  text: Type,
  textarea: AlignLeft,
  email: Mail,
  phone: Phone,
  url: Link2,
  integer: Hash,
  number: DecimalsArrowRight,
  date: Calendar,
  choice: CircleDot,
  multiChoice: ListChecks,
  checkbox: SquareCheck,
};

const groups: readonly (readonly Control[])[] = [
  ["text", "textarea", "email", "phone", "url"],
  ["integer", "number", "date"],
  ["choice", "multiChoice", "checkbox"],
];

/** The controls a site supports, with similar ones together whatever order its code lists them in. */
export function groupControls(controls: readonly Control[]) {
  return groups
    .map((group) => group.filter((control) => controls.includes(control)))
    .filter((group) => group.length > 0);
}

export function describeLimits(t: TFunction, question: Question, locale: string) {
  switch (question.control) {
    case "text":
    case "textarea":
      return question.maxLength === undefined
        ? undefined
        : t("forms.limits.maxLength", { max: question.maxLength.toLocaleString(locale) });
    case "integer":
    case "number": {
      const format = { maximumSignificantDigits: 17 };
      const min = question.min?.toLocaleString(locale, format);
      const max = question.max?.toLocaleString(locale, format);
      if (min !== undefined && max !== undefined) return t("forms.limits.range", { min, max });
      if (min !== undefined) return t("forms.limits.min", { min });
      return max === undefined ? undefined : t("forms.limits.max", { max });
    }
    case "choice":
    case "multiChoice": {
      const { options, optionLabels } = question;
      const labels = options.map((value) => optionLabel(optionLabels, value));
      return labels.filter(Boolean).join(", ") || undefined;
    }
    default:
      return undefined;
  }
}

export function describeCondition(t: TFunction, { question, answer }: ShownWhen) {
  if (answer === true) return t("forms.condition.ticked", { question });
  if (answer === false) return t("forms.condition.unticked", { question });
  return t("forms.condition.answered", { question, answer });
}
