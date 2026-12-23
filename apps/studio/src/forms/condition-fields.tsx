import { useTranslation } from "react-i18next";

import { Field } from "../components/field.tsx";
import { Segments } from "../components/segments.tsx";
import { Select } from "../components/select.tsx";
import {
  conditionSources,
  parentOf,
  shownText,
  type Condition,
  type QuestionRow,
  type Row,
} from "./rows.ts";

interface ConditionFieldsProps {
  rows: readonly Row[];
  index: number;
  value: Condition | undefined;
  original: string;
  error: string | undefined;
  onChange: (condition: Condition | undefined) => void;
}

function firstAnswer({ control, choices }: QuestionRow) {
  if (control === "checkbox") return true;
  return choices.find(({ value }) => value.trim())?.key ?? "";
}

export function ConditionFields({
  rows,
  index,
  value,
  original,
  error,
  onChange,
}: ConditionFieldsProps) {
  const { t } = useTranslation();
  const sources = conditionSources(rows, index);
  const parent = value && parentOf(value, rows);
  const nearest = sources.at(-1);
  const nameOf = ({ label }: QuestionRow) => label[original]?.trim() || t("forms.untitled");

  if (!value && !nearest) {
    return (
      <div>
        <p className="font-medium">{t("forms.condition.title")}</p>
        <p className="text-muted mt-0.5 text-pretty">{t("forms.condition.unavailable")}</p>
      </div>
    );
  }

  // A question that moved below this one stays selected, so the author can see what is wrong.
  const questions = parent && !sources.includes(parent) ? [...sources, parent] : sources;
  const answers =
    parent?.control === "checkbox"
      ? [
          { value: "true", label: t("forms.condition.isTicked") },
          { value: "false", label: t("forms.condition.isUnticked") },
        ]
      : (parent?.choices ?? [])
          .filter(({ value: stored }) => stored.trim())
          .map(({ key, label }) => ({ value: key, label: shownText(label, original, original) }));
  const answer = String(value?.equals ?? "");
  const known = answers.some((item) => item.value === answer);

  return (
    <div className="grid gap-3">
      <div className="grid gap-1.5">
        <p className="font-medium">{t("forms.condition.title")}</p>
        <div className="sm:max-w-80">
          <Segments
            label={t("forms.condition.title")}
            value={value ? "conditional" : "always"}
            onChange={(next) => {
              onChange(
                next === "conditional" && nearest
                  ? { question: nearest.key, equals: firstAnswer(nearest) }
                  : undefined,
              );
            }}
            options={[
              { value: "always", label: t("forms.condition.always") },
              { value: "conditional", label: t("forms.condition.conditional") },
            ]}
          />
        </div>
      </div>
      {value && (
        <div className="grid gap-3 sm:grid-cols-2 sm:gap-4">
          <Field label={t("forms.condition.question")} error={error}>
            {(control) => (
              <Select
                {...control}
                value={parent?.key ?? ""}
                onChange={({ target }) => {
                  const next = questions.find(({ key }) => key === target.value);
                  if (next) onChange({ question: next.key, equals: firstAnswer(next) });
                }}
              >
                {!parent && (
                  <option value="" disabled>
                    {t("forms.condition.choose")}
                  </option>
                )}
                {questions.map((question) => (
                  <option key={question.key} value={question.key}>
                    {nameOf(question)}
                  </option>
                ))}
              </Select>
            )}
          </Field>
          <Field label={t("forms.condition.answer")}>
            {(control) => (
              <Select
                {...control}
                aria-invalid={parent !== undefined && !known}
                disabled={!answers.length}
                value={known ? answer : ""}
                onChange={({ target }) =>
                  onChange({
                    ...value,
                    equals: parent?.control === "checkbox" ? target.value === "true" : target.value,
                  })
                }
              >
                {!known && (
                  <option value="" disabled>
                    {t("forms.condition.choose")}
                  </option>
                )}
                {answers.map((item) => (
                  <option key={item.value} value={item.value}>
                    {item.label}
                  </option>
                ))}
              </Select>
            )}
          </Field>
        </div>
      )}
    </div>
  );
}
