import type { Control } from "@pakshi/staff";
import { ArrowDown, ArrowUp, Lock, ListStart, Trash2 } from "lucide-react";
import { useState, type ReactNode } from "react";
import { useTranslation } from "react-i18next";

import { Button, IconButton } from "../components/button.tsx";
import { Checkbox } from "../components/checkbox.tsx";
import { Field, TextField } from "../components/field.tsx";
import { Select } from "../components/select.tsx";
import { ChoiceFields } from "./choice-fields.tsx";
import { ConditionFields } from "./condition-fields.tsx";
import { groupControls } from "./controls.ts";
import { FileFields } from "./file-fields.tsx";
import type { Problem } from "./problems.ts";
import {
  hasChoices,
  languagesOf,
  suggestId,
  withControl,
  type Contract,
  type QuestionRow,
  type Row,
  type StepRow,
} from "./rows.ts";

function useProblemText(problems: readonly Problem[]) {
  const { t } = useTranslation();
  return (...kinds: Problem["kind"][]) => {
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
  };
}

interface QuestionFieldsProps {
  form: Contract;
  rows: readonly Row[];
  index: number;
  row: QuestionRow;
  /** True when the site already stores answers under this question's ID. */
  live: boolean;
  locked: boolean;
  takenIds: ReadonlySet<string>;
  problems: readonly Problem[];
  onChange: (row: QuestionRow) => void;
  footer: ReactNode;
}

export function QuestionFields({
  form,
  rows,
  index,
  row,
  live,
  locked,
  takenIds,
  problems,
  onChange,
  footer,
}: QuestionFieldsProps) {
  const { t } = useTranslation();
  const { original } = languagesOf(form);
  const message = useProblemText(problems);
  const { control } = row;
  const conditional = form.features?.includes("conditions") && !locked;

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
        error={message("label", "server")}
        value={row.label[original] ?? ""}
        onChange={({ target }) =>
          onChange({
            ...row,
            label: { ...row.label, [original]: target.value },
            id: row.idFollowsLabel ? suggestId(target.value, takenIds) : row.id,
          })
        }
      />
      <TextField
        label={t("forms.field.help")}
        placeholder={t("common.optional")}
        value={row.help[original] ?? ""}
        onChange={({ target }) =>
          onChange({ ...row, help: { ...row.help, [original]: target.value } })
        }
      />
      <TypeField
        controls={form.controls}
        value={control}
        disabled={locked}
        error={message("control", "contract")}
        onChange={(next) => onChange(withControl(row, next))}
      />

      {(control === "text" || control === "textarea") && (
        <NumberField
          label={t("forms.field.maxLength")}
          value={row.maxLength}
          error={message("maxLength")}
          onChange={(maxLength) => onChange({ ...row, maxLength })}
        />
      )}
      {(control === "integer" || control === "number") && (
        <div className="grid gap-6 sm:grid-cols-2 sm:gap-4">
          <NumberField
            label={t("forms.field.min")}
            decimal={control === "number"}
            value={row.min}
            error={message("integer", "number", "range")}
            onChange={(min) => onChange({ ...row, min })}
          />
          <NumberField
            label={t("forms.field.max")}
            decimal={control === "number"}
            value={row.max}
            onChange={(max) => onChange({ ...row, max })}
          />
        </div>
      )}
      {hasChoices(control) && (
        <ChoiceFields
          choices={row.choices}
          original={original}
          error={message("options", "blankOption", "duplicateOption")}
          onChange={(choices) => onChange({ ...row, choices })}
        />
      )}

      {control === "file" && (
        <FileFields
          accept={row.accept}
          maxBytes={row.maxBytes}
          error={message("fileTypes")}
          onChange={(limits) => onChange({ ...row, ...limits })}
        />
      )}

      <Checkbox
        label={t(control === "checkbox" ? "forms.field.mustTick" : "forms.field.required")}
        checked={row.required}
        disabled={locked}
        onChange={(required) => onChange({ ...row, required })}
      />
      {(conditional || row.showWhen) && (
        <ConditionFields
          rows={rows}
          index={index}
          value={row.showWhen}
          original={original}
          error={message(
            "conditionLost",
            "conditionLater",
            "conditionNeeded",
            "conditionUnsupported",
          )}
          onChange={(showWhen) => onChange({ ...row, showWhen })}
        />
      )}
      <TextField
        label={t("forms.field.id")}
        help={t(live && !locked ? "forms.field.idLiveHelp" : "forms.field.idHelp")}
        error={message("id", "duplicateId")}
        value={row.id}
        disabled={locked}
        autoCapitalize="none"
        autoComplete="off"
        spellCheck={false}
        onChange={({ target }) => onChange({ ...row, idFollowsLabel: false, id: target.value })}
      />
      {footer}
    </div>
  );
}

interface StepFieldsProps {
  row: StepRow;
  original: string;
  problems: readonly Problem[];
  onChange: (row: StepRow) => void;
  footer: ReactNode;
}

export function StepFields({ row, original, problems, onChange, footer }: StepFieldsProps) {
  const { t } = useTranslation();
  const message = useProblemText(problems);
  return (
    <div className="grid gap-6">
      <TextField
        label={t("forms.step.title")}
        help={t("forms.step.help")}
        error={message("stepTitle", "stepEmpty", "stepUnsupported")}
        value={row.title[original] ?? ""}
        onChange={({ target }) =>
          onChange({ ...row, title: { ...row.title, [original]: target.value } })
        }
      />
      {footer}
    </div>
  );
}

interface RowActionsProps {
  first: boolean;
  last: boolean;
  removeLabel: string;
  onMove: (offset: -1 | 1) => void;
  onStartStep?: (() => void) | undefined;
  onRemove: (() => void) | undefined;
}

export function RowActions({
  first,
  last,
  removeLabel,
  onMove,
  onStartStep,
  onRemove,
}: RowActionsProps) {
  const { t } = useTranslation();
  return (
    <div className="border-line flex flex-wrap items-center gap-1 border-t pt-4">
      {!(first && last) && (
        <>
          <IconButton label={t("forms.moveUp")} disabled={first} onClick={() => onMove(-1)}>
            <ArrowUp aria-hidden />
          </IconButton>
          <IconButton label={t("forms.moveDown")} disabled={last} onClick={() => onMove(1)}>
            <ArrowDown aria-hidden />
          </IconButton>
        </>
      )}
      <div className="ml-auto flex flex-wrap justify-end gap-1">
        {onStartStep && (
          <Button variant="quiet" icon={<ListStart aria-hidden />} onClick={onStartStep}>
            {t("forms.step.startHere")}
          </Button>
        )}
        {onRemove && (
          <Button variant="quiet" icon={<Trash2 aria-hidden />} onClick={onRemove}>
            {removeLabel}
          </Button>
        )}
      </div>
    </div>
  );
}

interface TypeFieldProps {
  controls: readonly Control[];
  value: Control;
  disabled: boolean;
  error: string | undefined;
  onChange: (control: Control) => void;
}

function TypeField({ controls, value, disabled, error, onChange }: TypeFieldProps) {
  const { t } = useTranslation();
  // A draft can hold a type that the current release no longer supports.
  const groups = groupControls(controls.includes(value) ? controls : [...controls, value]);
  return (
    <Field label={t("forms.field.type")} error={error}>
      {(control) => (
        <Select
          {...control}
          value={value}
          disabled={disabled}
          onChange={({ target }) => {
            const next = groups.flat().find((name) => name === target.value);
            if (next) onChange(next);
          }}
        >
          {groups.map((group, index) => [
            index > 0 && <hr key={group[0]} />,
            ...group.map((name) => (
              <option key={name} value={name}>
                {t(`forms.control.${name}`)}
              </option>
            )),
          ])}
        </Select>
      )}
    </Field>
  );
}

interface NumberFieldProps {
  label: string;
  decimal?: boolean;
  value: number | undefined;
  error?: string | undefined;
  onChange: (value: number | undefined) => void;
}

function NumberField({ label, decimal = false, value, error, onChange }: NumberFieldProps) {
  const { t, i18n } = useTranslation();
  const comma = decimal && i18n.language === "fr";
  const [text, setText] = useState(() => {
    const written = value?.toString() ?? "";
    return comma ? written.replace(".", ",") : written;
  });
  return (
    <TextField
      label={label}
      inputMode={decimal ? "decimal" : "numeric"}
      autoComplete="off"
      placeholder={t("common.optional")}
      error={error}
      value={text}
      onChange={({ target }) => {
        setText(target.value);
        const entered = target.value.trim();
        onChange(entered ? Number(comma ? entered.replace(",", ".") : entered) : undefined);
      }}
    />
  );
}
