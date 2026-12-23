import type { Control, Question } from "@pakshi/staff";
import type { TFunction } from "i18next";
import { Calendar, CircleDot, Hash, Type, type LucideIcon } from "lucide-react";

export const controlIcons: Record<Control, LucideIcon> = {
  text: Type,
  integer: Hash,
  date: Calendar,
  choice: CircleDot,
};

export function describeLimits(t: TFunction, question: Question, locale: string) {
  switch (question.control) {
    case "text":
      return question.maxLength === undefined
        ? undefined
        : t("forms.limits.maxLength", { max: question.maxLength.toLocaleString(locale) });
    case "integer": {
      const min = question.min?.toLocaleString(locale);
      const max = question.max?.toLocaleString(locale);
      if (min !== undefined && max !== undefined) return t("forms.limits.range", { min, max });
      if (min !== undefined) return t("forms.limits.min", { min });
      return max === undefined ? undefined : t("forms.limits.max", { max });
    }
    case "choice":
      return question.options.filter(Boolean).join(", ") || undefined;
    case "date":
      return undefined;
  }
}
