import { Radio } from "@base-ui/react/radio";
import { RadioGroup } from "@base-ui/react/radio-group";
import type { Control, FormSummary, Question } from "@pakshi/staff";
import clsx from "clsx";
import { ArrowDown, ArrowUp, Lock, Plus, Trash2, X } from "lucide-react";
import { useId, useRef, useState } from "react";
import { flushSync } from "react-dom";
import { useTranslation } from "react-i18next";

import { Button, IconButton } from "../components/button.tsx";
import { Checkbox } from "../components/checkbox.tsx";
import { controlClass, TextField } from "../components/field.tsx";
import { controlIcons } from "./controls.ts";
import {
  requiredControl,
  suggestId,
  withControl,
  type EditableQuestion,
  type Problem,
} from "./questions.ts";

type ChoiceQuestion = Extract<Question, { control: "choice" }>;

interface QuestionFieldsProps {
  form: FormSummary;
  item: EditableQuestion;
  takenIds: ReadonlySet<string>;
  problems: readonly Problem[];
  onChange: (item: EditableQuestion) => void;
  onMove: ((offset: -1 | 1) => void) | undefined;
  position: { first: boolean; last: boolean };
  onRemove: () => void;
}

export function isLocked(form: FormSummary, question: Question) {
  const control = requiredControl(form, question.id);
  return control === question.control && question.required === true;
}

export function QuestionFields({
  form,
  item,
  takenIds,
  problems,
  onChange,
  onMove,
  position,
  onRemove,
}: QuestionFieldsProps) {
  const { t } = useTranslation();
  const { question } = item;
  const locked = isLocked(form, question);
  const live = form.questions.some(({ id }) => id === question.id);

  function change(next: Question) {
    onChange({ ...item, question: next });
  }

  function message(...kinds: Problem["kind"][]) {
    const problem = problems.find(({ kind }) => kinds.includes(kind));
    if (!problem) return;
    switch (problem.kind) {
      case "control":
      case "contract":
        return t(`forms.problem.${problem.kind}`, {
          control: t(`forms.control.${problem.control}`),
        });
      case "server":
        return t("forms.problem.server", { reason: problem.reason });
      default:
        return t(`forms.problem.${problem.kind}`);
    }
  }

  return (
    <div className="grid gap-6">
      {locked && (
        <p className="text-muted flex gap-2.5 text-pretty">
          <Lock aria-hidden className="mt-0.5 size-4 shrink-0" />
          {t("forms.field.locked")}
        </p>
      )}
      <TextField
        label={t("forms.field.label")}
        help={t("forms.field.labelHelp")}
        error={message("label", "server")}
        value={question.label}
        onChange={({ target }) => {
          const id = item.idFollowsLabel ? suggestId(target.value, takenIds) : question.id;
          change({ ...question, label: target.value, id });
        }}
      />
      <TypePicker
        controls={form.controls}
        value={question.control}
        disabled={locked}
        error={message("control", "contract")}
        onChange={(control) => change(withControl(question, control))}
      />

      {question.control === "text" && (
        <NumberField
          label={t("forms.field.maxLength")}
          value={question.maxLength}
          error={message("maxLength")}
          onChange={(maxLength) => {
            const { maxLength: _previous, ...rest } = question;
            change(maxLength === undefined ? rest : { ...rest, maxLength });
          }}
        />
      )}
      {question.control === "integer" && (
        <div className="grid gap-6 sm:grid-cols-2 sm:gap-4">
          <NumberField
            label={t("forms.field.min")}
            value={question.min}
            error={message("integer", "range")}
            onChange={(min) => {
              const { min: _previous, ...rest } = question;
              change(min === undefined ? rest : { ...rest, min });
            }}
          />
          <NumberField
            label={t("forms.field.max")}
            value={question.max}
            onChange={(max) => {
              const { max: _previous, ...rest } = question;
              change(max === undefined ? rest : { ...rest, max });
            }}
          />
        </div>
      )}
      {question.control === "choice" && (
        <Choices
          question={question}
          error={message("options", "blankOption", "duplicateOption")}
          onChange={change}
        />
      )}

      <Checkbox
        label={t("forms.field.required")}
        checked={question.required === true}
        disabled={locked}
        onChange={(required) => change({ ...question, required })}
      />
      <TextField
        label={t("forms.field.id")}
        help={t(live && !locked ? "forms.field.idLiveHelp" : "forms.field.idHelp")}
        error={message("id", "duplicateId")}
        value={question.id}
        disabled={locked}
        autoCapitalize="none"
        autoComplete="off"
        spellCheck={false}
        onChange={({ target }) =>
          onChange({ ...item, idFollowsLabel: false, question: { ...question, id: target.value } })
        }
      />

      <div className="border-line flex flex-wrap items-center gap-1 border-t pt-4">
        {onMove && (
          <>
            <IconButton
              label={t("forms.moveUp")}
              disabled={position.first}
              onClick={() => onMove(-1)}
            >
              <ArrowUp aria-hidden />
            </IconButton>
            <IconButton
              label={t("forms.moveDown")}
              disabled={position.last}
              onClick={() => onMove(1)}
            >
              <ArrowDown aria-hidden />
            </IconButton>
          </>
        )}
        {!locked && (
          <div className="ml-auto">
            <Button variant="quiet" icon={<Trash2 aria-hidden />} onClick={onRemove}>
              {t("forms.remove")}
            </Button>
          </div>
        )}
      </div>
    </div>
  );
}

interface TypePickerProps {
  controls: readonly Control[];
  value: Control;
  disabled: boolean;
  error: string | undefined;
  onChange: (control: Control) => void;
}

function TypePicker({ controls, value, disabled, error, onChange }: TypePickerProps) {
  const { t } = useTranslation();
  const id = useId();
  // A draft can hold a type that the current release no longer supports.
  const options = controls.includes(value) ? controls : [...controls, value];
  return (
    <div className="grid gap-1.5">
      <span id={id} className="font-medium">
        {t("forms.field.type")}
      </span>
      <RadioGroup
        aria-labelledby={id}
        aria-describedby={error ? `${id}-error` : undefined}
        value={value}
        disabled={disabled}
        onValueChange={(next: Control) => onChange(next)}
        className="grid grid-cols-2 gap-2 sm:grid-cols-4"
      >
        {options.map((control) => {
          const Icon = controlIcons[control];
          return (
            <Radio.Root
              key={control}
              value={control}
              className="ring-control/60 hover:ring-control data-checked:ring-river data-disabled:bg-mist data-disabled:text-muted data-disabled:data-checked:ring-control flex h-11 cursor-pointer items-center gap-2 rounded-lg bg-white px-3 ring-1 transition-shadow duration-150 select-none ring-inset data-checked:font-medium data-checked:ring-2 data-disabled:cursor-default lg:h-9"
            >
              <Icon aria-hidden className="size-4 shrink-0" />
              <span className="truncate">{t(`forms.control.${control}`)}</span>
            </Radio.Root>
          );
        })}
      </RadioGroup>
      {error && (
        <p id={`${id}-error`} className="text-danger text-pretty">
          {error}
        </p>
      )}
    </div>
  );
}

interface NumberFieldProps {
  label: string;
  value: number | undefined;
  error?: string | undefined;
  onChange: (value: number | undefined) => void;
}

function NumberField({ label, value, error, onChange }: NumberFieldProps) {
  const { t } = useTranslation();
  const [text, setText] = useState(value?.toString() ?? "");
  return (
    <TextField
      label={label}
      inputMode="numeric"
      autoComplete="off"
      placeholder={t("common.optional")}
      error={error}
      value={text}
      onChange={({ target }) => {
        setText(target.value);
        const entered = target.value.trim();
        onChange(entered ? Number(entered) : undefined);
      }}
    />
  );
}

interface ChoicesProps {
  question: ChoiceQuestion;
  error: string | undefined;
  onChange: (question: ChoiceQuestion) => void;
}

function Choices({ question, error, onChange }: ChoicesProps) {
  const { t } = useTranslation();
  const list = useRef<HTMLOListElement>(null);
  const id = useId();
  const { options } = question;

  function focus(index: number) {
    list.current?.querySelectorAll("input")[index]?.focus();
  }

  function update(next: string[], focused?: number) {
    flushSync(() => onChange({ ...question, options: next }));
    if (focused !== undefined) focus(focused);
  }

  function move(index: number, offset: -1 | 1) {
    const next = [...options];
    next.splice(index + offset, 0, ...next.splice(index, 1));
    update(next);
  }

  return (
    <fieldset className="grid gap-1.5" aria-describedby={error ? `${id}-error` : undefined}>
      <legend className="mb-1.5 font-medium">{t("forms.field.options")}</legend>
      <ol ref={list} className="grid gap-2">
        {options.map((option, index) => {
          const name = option.trim() || t("forms.field.optionLabel", { position: index + 1 });
          return (
            // Choices have no identity of their own, and the inputs hold no state to mix up.
            <li key={index} className="flex items-center gap-0.5">
              <input
                aria-label={t("forms.field.optionLabel", { position: index + 1 })}
                aria-invalid={error !== undefined && !option.trim()}
                value={option}
                onChange={({ target }) => update(options.with(index, target.value))}
                onPaste={(event) => {
                  const lines = event.clipboardData
                    .getData("text")
                    .split(/\r?\n/)
                    .map((line) => line.trim())
                    .filter(Boolean);
                  if (lines.length < 2) return;
                  event.preventDefault();
                  const kept = option.trim() ? [option, ...lines] : lines;
                  update(options.toSpliced(index, 1, ...kept), index + kept.length - 1);
                }}
                onKeyDown={(event) => {
                  if (event.key === "Enter" && !event.nativeEvent.isComposing) {
                    event.preventDefault();
                    update(options.toSpliced(index + 1, 0, ""), index + 1);
                  }
                  if (event.key === "Backspace" && !option && options.length > 1) {
                    event.preventDefault();
                    update(options.toSpliced(index, 1), Math.max(0, index - 1));
                  }
                }}
                className={clsx(controlClass, "mr-1.5")}
              />
              <IconButton
                label={t("forms.moveOptionUp", { option: name })}
                disabled={index === 0}
                onClick={() => move(index, -1)}
              >
                <ArrowUp aria-hidden />
              </IconButton>
              <IconButton
                label={t("forms.moveOptionDown", { option: name })}
                disabled={index === options.length - 1}
                onClick={() => move(index, 1)}
              >
                <ArrowDown aria-hidden />
              </IconButton>
              <IconButton
                label={t("forms.field.removeOption", { option: name })}
                onClick={() =>
                  update(options.toSpliced(index, 1), Math.min(index, options.length - 2))
                }
              >
                <X aria-hidden />
              </IconButton>
            </li>
          );
        })}
      </ol>
      {error && (
        <p id={`${id}-error`} className="text-danger text-pretty">
          {error}
        </p>
      )}
      <div className="mt-1">
        <Button
          icon={<Plus aria-hidden />}
          onClick={() => update([...options, ""], options.length)}
        >
          {t("forms.field.addOption")}
        </Button>
      </div>
    </fieldset>
  );
}
