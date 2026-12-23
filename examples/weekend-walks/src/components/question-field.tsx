import type { Question } from "@pakshi/forms";
import { type ReactNode, useId } from "react";

import type { Entry } from "../enquiry";
import type { Locale } from "../locale";
import { type Messages, describeProblem, messages } from "../messages";

interface QuestionFieldProps {
  question: Question;
  entry: Entry;
  problem: string | undefined;
  onChange: (entry: Entry) => void;
  locale: Locale;
  /** Set when the question isn't written in the page's language. */
  lang: string | undefined;
}

function OptionalMark({ question, t }: { question: Question; t: Messages }) {
  return question.required ? null : <span className="text-sm text-slate-600">{t.optional}</span>;
}

function Tick({ children }: { children: ReactNode }) {
  return <label className="tick">{children}</label>;
}

export function QuestionField({
  question,
  entry,
  problem,
  onChange,
  locale,
  lang,
}: QuestionFieldProps) {
  const t = messages[locale];
  const id = useId();
  const { label, help, control, required } = question;
  const [text = ""] = entry;
  const maxLength = control === "textarea" ? question.maxLength : undefined;

  const helpId = help ? `${id}-help` : undefined;
  const countId = maxLength === undefined ? undefined : `${id}-count`;
  const problemId = problem ? `${id}-problem` : undefined;
  const describedBy = [problemId, helpId, countId].filter(Boolean).join(" ") || undefined;

  const hint = help && (
    <p id={helpId} lang={lang} className="text-slate-600">
      {help}
    </p>
  );
  const alert = problem && (
    <p id={problemId} className="font-medium text-red-800">
      {describeProblem(problem, question, locale)}
    </p>
  );

  if (control === "checkbox") {
    return (
      <div className="grid min-w-0 gap-2">
        <Tick>
          <input
            type="checkbox"
            name={question.id}
            checked={entry.length > 0}
            required={required}
            aria-invalid={Boolean(problem)}
            aria-describedby={describedBy}
            onChange={(event) => onChange(event.target.checked ? ["on"] : [])}
          />
          <span lang={lang} className="font-bold">
            {label}
          </span>
        </Tick>
        {hint}
        {alert}
      </div>
    );
  }

  if (control === "multiChoice") {
    return (
      <fieldset aria-describedby={describedBy} className="grid min-w-0 gap-2">
        <legend className="mb-2 flex flex-wrap items-baseline gap-x-2">
          <span lang={lang} className="font-bold">
            {label}
          </span>
          <OptionalMark question={question} t={t} />
        </legend>
        {hint}
        <div className="grid gap-2">
          {question.options.map((option) => (
            <Tick key={option}>
              <input
                type="checkbox"
                name={question.id}
                value={option}
                checked={entry.includes(option)}
                aria-invalid={Boolean(problem)}
                onChange={(event) =>
                  onChange(
                    event.target.checked
                      ? [...entry, option]
                      : entry.filter((other) => other !== option),
                  )
                }
              />
              <span lang={lang}>{question.optionLabels?.[option] ?? option}</span>
            </Tick>
          ))}
        </div>
        {alert}
      </fieldset>
    );
  }

  const field = {
    id,
    name: question.id,
    required,
    value: text,
    "aria-invalid": Boolean(problem),
    "aria-describedby": describedBy,
  };
  return (
    <div className="grid min-w-0 gap-2">
      <div className="flex flex-wrap items-baseline gap-x-2">
        <label htmlFor={id} lang={lang} className="font-bold">
          {label}
        </label>
        <OptionalMark question={question} t={t} />
      </div>
      {hint}
      {control === "choice" ? (
        <select {...field} onChange={(event) => onChange([event.target.value])}>
          <option value="">{t.chooseOption}</option>
          {question.options.map((option) => (
            <option key={option} value={option} lang={lang}>
              {question.optionLabels?.[option] ?? option}
            </option>
          ))}
        </select>
      ) : control === "textarea" ? (
        <textarea {...field} rows={4} onChange={(event) => onChange([event.target.value])} />
      ) : (
        <input
          {...field}
          {...inputProps(question)}
          onChange={(event) => onChange([event.target.value])}
        />
      )}
      {maxLength !== undefined && (
        <p
          id={countId}
          className={`text-sm tabular-nums ${text.length > maxLength ? "text-red-800" : "text-slate-600"}`}
        >
          {t.charactersUsed(text.length, maxLength)}
        </p>
      )}
      {alert}
    </div>
  );
}

function inputProps(question: Question) {
  switch (question.control) {
    case "integer":
    case "number": {
      const { control, min, max } = question;
      const whole = control === "integer";
      return {
        type: "number",
        min,
        max,
        step: whole ? 1 : "any",
        // These phone keypads have no minus sign.
        inputMode: min !== undefined && min >= 0 ? (whole ? "numeric" : "decimal") : undefined,
      } as const;
    }
    case "email":
      return { type: "email", autoComplete: "email", autoCapitalize: "none", spellCheck: false };
    case "phone":
      return { type: "tel", autoComplete: "tel" };
    case "url":
      return { type: "url", autoComplete: "url", autoCapitalize: "none", spellCheck: false };
    case "date":
      return { type: "date" };
    default:
      return { type: "text" };
  }
}
