import clsx from "clsx";
import { ArrowDown, ArrowUp, Plus, X } from "lucide-react";
import { useId, useRef } from "react";
import { flushSync } from "react-dom";
import { useTranslation } from "react-i18next";

import { Button, IconButton } from "../components/button.tsx";
import { controlClass } from "../components/field.tsx";
import { blankChoice, rewordChoice, type Choice } from "./rows.ts";

interface ChoiceFieldsProps {
  choices: readonly Choice[];
  original: string;
  error: string | undefined;
  onChange: (choices: readonly Choice[]) => void;
}

export function ChoiceFields({ choices, original, error, onChange }: ChoiceFieldsProps) {
  const { t } = useTranslation();
  const list = useRef<HTMLOListElement>(null);
  const id = useId();

  function update(next: readonly Choice[], focused?: number) {
    flushSync(() => onChange(next));
    if (focused !== undefined) list.current?.querySelectorAll("input")[focused]?.focus();
  }

  function move(index: number, offset: -1 | 1) {
    const next = [...choices];
    next.splice(index + offset, 0, ...next.splice(index, 1));
    update(next);
  }

  function paste(index: number, choice: Choice, lines: readonly string[]) {
    const blank = !choice.label[original]?.trim();
    const next = blank ? choices.toSpliced(index, 1) : [...choices];
    let position = blank ? index : index + 1;
    for (const line of lines) {
      next.splice(position++, 0, rewordChoice(next, blankChoice(), line, original));
    }
    update(next, position - 1);
  }

  return (
    <fieldset className="grid gap-1.5" aria-describedby={error ? `${id}-error` : undefined}>
      <legend className="mb-1.5 font-medium">{t("forms.field.options")}</legend>
      <ol ref={list} className="grid gap-2">
        {choices.map((choice, index) => {
          const text = choice.label[original] ?? "";
          const position = t("forms.field.optionLabel", { position: index + 1 });
          const name = text.trim() || position;
          return (
            <li key={choice.key} className="flex items-center gap-0.5">
              <input
                aria-label={position}
                aria-invalid={error !== undefined && !text.trim()}
                value={text}
                onChange={({ target }) =>
                  update(choices.with(index, rewordChoice(choices, choice, target.value, original)))
                }
                onPaste={(event) => {
                  const lines = event.clipboardData
                    .getData("text")
                    .split(/\r?\n/)
                    .map((line) => line.trim())
                    .filter(Boolean);
                  if (lines.length < 2) return;
                  event.preventDefault();
                  paste(index, choice, lines);
                }}
                onKeyDown={(event) => {
                  if (event.key === "Enter" && !event.nativeEvent.isComposing) {
                    event.preventDefault();
                    update(choices.toSpliced(index + 1, 0, blankChoice()), index + 1);
                  }
                  if (event.key === "Backspace" && !text && choices.length > 1) {
                    event.preventDefault();
                    update(choices.toSpliced(index, 1), Math.max(0, index - 1));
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
                disabled={index === choices.length - 1}
                onClick={() => move(index, 1)}
              >
                <ArrowDown aria-hidden />
              </IconButton>
              <IconButton
                label={t("forms.field.removeOption", { option: name })}
                onClick={() =>
                  update(choices.toSpliced(index, 1), Math.min(index, choices.length - 2))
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
          onClick={() => update([...choices, blankChoice()], choices.length)}
        >
          {t("forms.field.addOption")}
        </Button>
      </div>
    </fieldset>
  );
}
