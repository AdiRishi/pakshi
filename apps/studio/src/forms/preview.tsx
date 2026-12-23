import type { Answers, Question } from "@pakshi/staff";
import type { TFunction } from "i18next";
import { useId, useRef, useState, type ReactNode } from "react";
import { flushSync } from "react-dom";
import { useTranslation } from "react-i18next";

import { Button } from "../components/button.tsx";
import { controlClass, Field } from "../components/field.tsx";
import { formatBytes, optionLabel } from "../format.ts";
import { Language } from "../i18n/index.ts";
import { describeTypes } from "./controls.ts";
import type { FileQuestion } from "./files.ts";
import { PreviewFile } from "./preview-file.tsx";
import { runForm, type Files } from "./visitor.ts";

type Answer = Answers[string];

interface PreviewProps {
  questions: readonly Question[];
  /** Missing for a site with one language. */
  locale: string | undefined;
  /** The question being edited. Opening one shows its step. */
  editing: string | undefined;
}

/** Runs the draft with the same rules as the site, so conditions and checks behave as they will live. */
export function Preview({ questions, locale, editing }: PreviewProps) {
  const { t, i18n } = useTranslation();
  const [answers, setAnswers] = useState<Answers>({});
  const [files, setFiles] = useState<Files>({});
  const [position, setPosition] = useState(0);
  const [checked, setChecked] = useState(false);
  const [finished, setFinished] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const form = useRef<HTMLFormElement>(null);
  const heading = useRef<HTMLHeadingElement>(null);

  // The visitor's words follow the form's language, and the rest of Studio keeps its own.
  const language = Language.safeParse(locale?.split("-")[0]);
  const spoken = language.success ? language.data : i18n.language;
  const visitor = i18n.getFixedT(spoken);

  const { steps, errors } = runForm(questions, answers, locale, files);
  const current = Math.min(position, steps.length - 1);
  const step = steps[current];

  const [followed, setFollowed] = useState<string>();
  if (editing !== followed) {
    setFollowed(editing);
    // A question that a condition hides has no step, so show the one it would appear in.
    const before = questions.slice(0, questions.findIndex(({ id }) => id === editing) + 1);
    const nearest = before.findLast(({ id }) => placeOf(steps, id) !== -1);
    const target = nearest ? placeOf(steps, nearest.id) : -1;
    if (target !== -1 && target !== current) {
      setPosition(target);
      setChecked(false);
      setFinished(false);
    }
  }

  function answer(id: string, value: Answer | undefined) {
    const { [id]: _previous, ...rest } = answers;
    const blank = value === undefined || value === "" || (Array.isArray(value) && !value.length);
    setAnswers(blank ? rest : { ...rest, [id]: value });
  }

  function attach(id: string, file: File | undefined) {
    const { [id]: _previous, ...rest } = files;
    setFiles(file ? { ...rest, [id]: file } : rest);
  }

  function show(next: number) {
    flushSync(() => {
      setPosition(next);
      setChecked(false);
    });
    heading.current?.focus();
  }

  function advance() {
    // An earlier step can need attention again after the author edits its questions.
    const failing = steps.findIndex(({ questions: asked }) =>
      asked.some(({ id }) => Object.hasOwn(errors, id)),
    );
    if (failing !== -1 && failing <= current) {
      flushSync(() => {
        setPosition(failing);
        setChecked(true);
      });
      form.current?.querySelector<HTMLElement>("[aria-invalid='true'], [data-invalid]")?.focus();
    } else if (current < steps.length - 1) {
      show(current + 1);
    } else {
      setFinished(true);
    }
  }

  function restart() {
    setAnswers({});
    setFiles({});
    setFinished(false);
    setAttempt(attempt + 1);
    show(0);
  }

  if (!step) return <p className="text-muted px-1 py-6">{t("forms.preview.empty")}</p>;

  const title = step.title ?? "";
  return (
    <>
      <div className="flex min-h-8 items-start justify-between gap-4 px-1 pb-3">
        <p className="text-muted text-pretty">{t("forms.preview.help")}</p>
        {(finished || position > 0 || Object.keys({ ...answers, ...files }).length > 0) && (
          <button
            type="button"
            onClick={restart}
            className="decoration-control hover:decoration-ink shrink-0 underline underline-offset-4"
          >
            {t("forms.preview.restart")}
          </button>
        )}
      </div>
      <div className="ring-line rounded-xl bg-white p-5 ring-1 sm:p-6">
        {finished ? (
          <output className="block">
            <span className="block text-base font-semibold">{t("forms.preview.finished")}</span>
            <span className="text-muted mt-1 block text-pretty">
              {t("forms.preview.finishedHelp")}
            </span>
          </output>
        ) : (
          <form
            ref={form}
            key={attempt}
            noValidate
            aria-label={t("forms.preview.title")}
            lang={locale}
            onSubmit={(event) => {
              event.preventDefault();
              advance();
            }}
          >
            {(steps.length > 1 || title) && (
              <div className="mb-6">
                {steps.length > 1 && (
                  <>
                    <p className="text-muted tabular-nums">
                      {visitor("forms.preview.progress", {
                        position: current + 1,
                        total: steps.length,
                      })}
                    </p>
                    <div aria-hidden className="mt-2 flex gap-1">
                      {steps.map((_, index) => (
                        <span
                          key={index}
                          className={`h-1 flex-1 rounded-full transition-colors duration-200 ${
                            index <= current ? "bg-river" : "bg-line"
                          }`}
                        />
                      ))}
                    </div>
                  </>
                )}
                <h3 ref={heading} tabIndex={-1} className="mt-4 text-lg outline-none empty:hidden">
                  {title}
                </h3>
              </div>
            )}
            <div className="grid gap-6">
              {step.questions.map((question) => (
                <PreviewQuestion
                  // A new type needs a new input, because the old one can hold text it can't use.
                  key={`${question.id} ${question.control}`}
                  t={visitor}
                  locale={spoken}
                  question={question}
                  value={Object.hasOwn(answers, question.id) ? answers[question.id] : undefined}
                  file={Object.hasOwn(files, question.id) ? files[question.id] : undefined}
                  error={
                    (checked || Object.hasOwn(files, question.id)) &&
                    Object.hasOwn(errors, question.id)
                      ? errors[question.id]
                      : undefined
                  }
                  onChange={(value) => answer(question.id, value)}
                  onFile={(file) => attach(question.id, file)}
                />
              ))}
            </div>
            <div className="mt-7 flex flex-wrap gap-2">
              {current > 0 && (
                <Button onClick={() => show(current - 1)}>{visitor("forms.preview.back")}</Button>
              )}
              <Button type="submit" variant="primary">
                {visitor(
                  current < steps.length - 1 ? "forms.preview.continue" : "forms.preview.send",
                )}
              </Button>
            </div>
          </form>
        )}
      </div>
    </>
  );
}

function placeOf(steps: ReturnType<typeof runForm>["steps"], id: string) {
  return steps.findIndex((step) => step.questions.some((question) => question.id === id));
}

function describeAnswerError(t: TFunction, question: Question, code: string, locale: string) {
  if (question.control === "file") return describeFileError(t, question, code, locale);
  switch (code) {
    case "min":
    case "max":
      return t(`forms.preview.error.${code}`, {
        limit: "min" in question || "max" in question ? question[code] : undefined,
      });
    case "maxLength":
      return t("forms.preview.error.maxLength", {
        limit: "maxLength" in question ? question.maxLength : undefined,
      });
    case "integer":
    case "number":
    case "email":
    case "phone":
    case "url":
    case "date":
      return t(`forms.preview.error.${code}`);
    default:
      return t(
        question.control === "checkbox"
          ? "forms.preview.error.checkbox"
          : "forms.preview.error.required",
      );
  }
}

function describeFileError(t: TFunction, question: FileQuestion, code: string, locale: string) {
  switch (code) {
    case "fileType":
      return t("forms.preview.error.fileType", { types: describeTypes(question, locale) });
    case "fileSize":
      return t("forms.preview.error.fileSize", { size: formatBytes(question.maxBytes, locale) });
    case "fileEmpty":
      return t("forms.preview.error.fileEmpty");
    default:
      return t("forms.preview.error.file");
  }
}

interface PreviewQuestionProps {
  t: TFunction;
  locale: string;
  question: Question;
  value: Answer | undefined;
  file: File | undefined;
  error: string | undefined;
  onChange: (value: Answer | undefined) => void;
  onFile: (file: File | undefined) => void;
}

const inputProps = {
  text: {},
  email: { type: "email" },
  phone: { type: "tel" },
  url: { type: "url", placeholder: "https://" },
  date: { type: "date" },
} as const;

function PreviewQuestion({
  t,
  locale,
  question,
  value,
  file,
  error: code,
  onChange,
  onFile,
}: PreviewQuestionProps) {
  const { control, help, required } = question;
  const label = question.label || t("forms.untitled");
  const tag = required ? undefined : t("common.optional");
  const error = code && describeAnswerError(t, question, code, locale);

  if (control === "file") {
    return (
      <PreviewFile
        t={t}
        locale={locale}
        question={question}
        label={label}
        tag={tag}
        file={file}
        error={error}
        onChange={onFile}
      />
    );
  }
  if (control === "checkbox") {
    return (
      <CheckRow label={label} note={error || help} failed={Boolean(error)}>
        {(props) => (
          <input
            {...props}
            type="checkbox"
            checked={value === true}
            onChange={({ target }) => onChange(target.checked)}
            className={markClass}
          />
        )}
      </CheckRow>
    );
  }
  if (control === "choice" || control === "multiChoice") {
    return (
      <ChoiceGroup
        question={question}
        label={label}
        tag={tag}
        error={error}
        value={value}
        onChange={onChange}
      />
    );
  }
  return (
    <Field label={label} tag={tag} help={help} error={error}>
      {(props) =>
        control === "textarea" ? (
          <textarea
            {...props}
            rows={4}
            value={String(value ?? "")}
            onChange={({ target }) => onChange(target.value)}
            className={`${controlClass} h-auto! py-2`}
          />
        ) : control === "integer" || control === "number" ? (
          <NumberInput {...props} value={value} onChange={onChange} />
        ) : (
          <input
            {...props}
            {...inputProps[control]}
            autoComplete="off"
            value={String(value ?? "")}
            onChange={({ target }) => onChange(target.value)}
            className={controlClass}
          />
        )
      }
    </Field>
  );
}

const markClass = "accent-river mt-0.5 size-4 shrink-0 cursor-pointer";

interface CheckRowProps {
  label: string;
  note: string | undefined;
  failed: boolean;
  children: (props: {
    id: string;
    "aria-describedby": string | undefined;
    "aria-invalid": boolean;
  }) => ReactNode;
}

function CheckRow({ label, note, failed, children }: CheckRowProps) {
  const id = useId();
  return (
    <div className="flex gap-2.5">
      {children({
        id,
        "aria-describedby": note ? `${id}-note` : undefined,
        "aria-invalid": failed,
      })}
      <div className="min-w-0">
        <label htmlFor={id} className="font-medium wrap-anywhere">
          {label}
        </label>
        {note && (
          <p
            id={`${id}-note`}
            className={`mt-0.5 text-pretty ${failed ? "text-danger" : "text-muted"}`}
          >
            {note}
          </p>
        )}
      </div>
    </div>
  );
}

interface NumberInputProps {
  id: string;
  "aria-describedby": string | undefined;
  "aria-invalid": boolean;
  value: Answer | undefined;
  onChange: (value: Answer | undefined) => void;
}

function NumberInput({ value, onChange, ...props }: NumberInputProps) {
  const [text, setText] = useState(String(value ?? ""));
  return (
    <input
      {...props}
      inputMode="decimal"
      autoComplete="off"
      value={text}
      onChange={({ target }) => {
        setText(target.value);
        const entered = target.value.trim();
        const number = Number(entered);
        // Text that isn't a number stays as text, so the check can say so.
        onChange(entered && !Number.isNaN(number) ? number : entered);
      }}
      className={controlClass}
    />
  );
}

interface ChoiceGroupProps {
  question: Extract<Question, { control: "choice" | "multiChoice" }>;
  label: string;
  tag: string | undefined;
  error: string | undefined;
  value: Answer | undefined;
  onChange: (value: Answer | undefined) => void;
}

function ChoiceGroup({ question, label, tag, error, value, onChange }: ChoiceGroupProps) {
  const id = useId();
  const note = error ?? question.help;
  const many = question.control === "multiChoice";
  const chosen = Array.isArray(value) ? value : [];
  return (
    <fieldset aria-describedby={note ? `${id}-note` : undefined}>
      <legend className="flex w-full items-baseline justify-between gap-3">
        <span className="font-medium">{label}</span>
        {tag && <span className="text-muted">{tag}</span>}
      </legend>
      <div className="mt-1.5 grid">
        {question.options.filter(Boolean).map((option) => (
          <label key={option} className="flex cursor-pointer gap-2.5 py-1.5">
            <input
              type={many ? "checkbox" : "radio"}
              name={id}
              aria-invalid={Boolean(error)}
              checked={many ? chosen.includes(option) : value === option}
              onChange={({ target }) => {
                if (!many) onChange(option);
                else if (target.checked) onChange([...chosen, option]);
                else onChange(chosen.filter((item) => item !== option));
              }}
              className={markClass}
            />
            <span className="min-w-0 wrap-anywhere">
              {optionLabel(question.optionLabels, option)}
            </span>
          </label>
        ))}
      </div>
      {note && (
        <p id={`${id}-note`} className={`mt-1 text-pretty ${error ? "text-danger" : "text-muted"}`}>
          {note}
        </p>
      )}
    </fieldset>
  );
}
