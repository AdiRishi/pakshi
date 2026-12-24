import clsx from "clsx";
import { lazy, Suspense } from "react";
import { useTranslation } from "react-i18next";

import { useClock } from "../clock.ts";
import { Checkbox } from "../components/checkbox.tsx";
import { controlClass, Field } from "../components/field.tsx";
import { Select } from "../components/select.tsx";
import { useTimeZoneNote } from "../components/time-zone-note.tsx";
import { UnitField } from "../components/unit-field.tsx";
import { fromLocalInput, toLocalInput } from "../format.ts";
import { readLabel } from "../i18n/index.ts";
import { BlocksField } from "./blocks-field.tsx";
import { fieldLabel, optionName } from "./entries.ts";
import { Cluster, SourceText, useProblem } from "./field-frame.tsx";
import type { Input, Inputs } from "./inputs.ts";
import { MediaField } from "./media-field.tsx";
import { ScopeProvider, useScope, type Amend } from "./scope.ts";

const RichTextField = lazy(async () => ({
  default: (await import("./rich-text-field.tsx")).RichTextField,
}));

const textClass = clsx(controlClass, "read-only:bg-mist");

const joined = (...notes: readonly (string | undefined)[]) =>
  notes.filter(Boolean).join(" ") || undefined;

interface FieldListProps {
  inputs: Inputs;
  names: readonly string[];
  /** Where these fields sit in the entry, such as "body.0.data.". */
  prefix?: string;
  onChange: (name: string, amend: Amend) => void;
}

export function FieldList({ inputs, names, prefix = "", onChange }: FieldListProps) {
  const scope = useScope();
  const { source } = scope;
  return (
    <div className="grid grid-cols-1 gap-6">
      {names.map((name) => {
        const input = inputs[name];
        if (!input) return null;
        const original = prefix || !input.field.localized ? undefined : source?.inputs[name];
        const change = (amend: Amend) => onChange(name, amend);
        return (
          <ScopeProvider
            key={name}
            value={input.field.readOnly ? { ...scope, readOnly: true } : scope}
          >
            <div className="grid grid-cols-1 gap-2">
              <InputField
                label={fieldLabel(name, input.field)}
                path={prefix + name}
                input={input}
                onChange={change}
              />
              {original && <SourceText original={original} input={input} onChange={change} />}
            </div>
          </ScopeProvider>
        );
      })}
    </div>
  );
}

interface InputFieldProps {
  label: string;
  path: string;
  input: Input;
  onChange: (amend: Amend) => void;
}

export function InputField({ label, path, input, onChange }: InputFieldProps) {
  const { t } = useTranslation();
  const { locale, readOnly, Reference } = useScope();
  const error = useProblem(path, input.field);
  const { description } = input.field;
  const help = description && readLabel(description);
  const tag = input.field.required && input.type !== "boolean" ? t("content.required") : undefined;
  const writing = { lang: locale, dir: "auto", readOnly } as const;

  switch (input.type) {
    case "text":
      return (
        <Field label={label} tag={tag} help={help} error={error}>
          {(control) =>
            input.field.multiline ? (
              <textarea
                {...control}
                {...writing}
                rows={3}
                value={input.value}
                onChange={({ target }) => onChange(() => ({ ...input, value: target.value }))}
                className={clsx(textClass, "h-auto field-sizing-content min-h-20 py-2 lg:h-auto")}
              />
            ) : (
              <input
                {...control}
                {...writing}
                autoComplete="off"
                value={input.value}
                onChange={({ target }) => onChange(() => ({ ...input, value: target.value }))}
                className={textClass}
              />
            )
          }
        </Field>
      );
    case "list": {
      const { of } = input.field;
      return (
        <Field
          label={label}
          tag={tag}
          error={error}
          help={joined(
            help,
            of.type === "select"
              ? t("content.listOptions", { options: of.options.join(", ") })
              : t("content.list"),
          )}
        >
          {(control) => (
            <textarea
              {...control}
              {...writing}
              rows={3}
              value={input.value}
              onChange={({ target }) => onChange(() => ({ ...input, value: target.value }))}
              className={clsx(textClass, "h-auto field-sizing-content min-h-20 py-2 lg:h-auto")}
            />
          )}
        </Field>
      );
    }
    case "select": {
      const { options, required, emptyLabel } = input.field;
      const empty = emptyLabel ? readLabel(emptyLabel) : t("content.noOption");
      // Without a match, React would show the first real choice for one that a release removed.
      const value = options.includes(input.value) ? input.value : "";
      return (
        <Field label={label} tag={tag} help={help} error={error}>
          {(control) => (
            <Select
              {...control}
              disabled={readOnly}
              value={value}
              onChange={({ target }) => onChange(() => ({ ...input, value: target.value }))}
            >
              <option value="" disabled={required} hidden={required}>
                {required ? t("content.chooseOption") : empty}
              </option>
              {options.map((option) => (
                <option key={option} value={option}>
                  {optionName(input.field, option)}
                </option>
              ))}
            </Select>
          )}
        </Field>
      );
    }
    case "money":
      return (
        <UnitField
          label={label}
          tag={tag}
          help={help}
          error={error}
          unit={input.field.currency}
          readOnly={readOnly}
          value={input.value}
          onChange={({ target }) => onChange(() => ({ ...input, value: target.value }))}
        />
      );
    case "date":
      return (
        <Field label={label} tag={tag} help={help} error={error}>
          {(control) => (
            <input
              {...control}
              type="date"
              readOnly={readOnly}
              value={input.value}
              onChange={({ target }) => onChange(() => ({ ...input, value: target.value }))}
              className={clsx(textClass, "sm:max-w-48")}
            />
          )}
        </Field>
      );
    case "number":
    case "integer":
      return (
        <Field label={label} tag={tag} help={help} error={error}>
          {(control) => (
            <input
              {...control}
              readOnly={readOnly}
              inputMode={input.type === "integer" ? "numeric" : "decimal"}
              autoComplete="off"
              value={input.value}
              onChange={({ target }) => onChange(() => ({ ...input, value: target.value }))}
              className={clsx(textClass, "sm:max-w-48")}
            />
          )}
        </Field>
      );
    case "datetime":
      return (
        <DateField
          label={label}
          tag={tag}
          help={help}
          error={error}
          value={input.value}
          readOnly={readOnly}
          onChange={(value) => onChange(() => ({ ...input, value }))}
        />
      );
    case "boolean":
      return (
        <Checkbox
          label={label}
          help={help}
          checked={input.value}
          disabled={readOnly}
          onChange={(value) => onChange(() => ({ ...input, value }))}
        />
      );
    case "media":
      return (
        <Cluster label={label} tag={tag} help={help} path={path}>
          {() => <MediaField label={label} input={input} onChange={onChange} />}
        </Cluster>
      );
    case "richText":
      return (
        <Cluster label={label} tag={tag} help={help} path={path}>
          {(labelId) => (
            <Suspense fallback={<div className="ring-line h-32 rounded-lg ring-1 ring-inset" />}>
              <RichTextField
                labelId={labelId}
                invalid={error !== undefined}
                input={input}
                onChange={onChange}
              />
            </Suspense>
          )}
        </Cluster>
      );
    case "reference":
      return (
        <Cluster label={label} tag={tag} help={help} path={path}>
          {() => <Reference label={label} input={input} onChange={onChange} />}
        </Cluster>
      );
    case "group":
      return (
        <Cluster label={label} tag={tag} help={help} path={path}>
          {() => (
            <div className="border-line border-l pl-4 sm:pl-5">
              <FieldList
                inputs={input.value}
                names={Object.keys(input.value)}
                prefix={`${path}.`}
                onChange={(child, amend) =>
                  onChange((current) => {
                    const inner = current.type === "group" ? current.value[child] : undefined;
                    return current.type === "group" && inner
                      ? { ...current, value: { ...current.value, [child]: amend(inner) } }
                      : current;
                  })
                }
              />
            </div>
          )}
        </Cluster>
      );
    case "blocks":
      return (
        <Cluster label={label} tag={tag} help={help} path={path}>
          {() => <BlocksField path={path} input={input} onChange={onChange} />}
        </Cluster>
      );
  }
}

interface DateFieldProps {
  label: string;
  tag?: string | undefined;
  help?: string | undefined;
  error: string | undefined;
  value: string;
  readOnly?: boolean;
  onChange: (value: string) => void;
}

export function DateField({ label, tag, help, error, value, readOnly, onChange }: DateFieldProps) {
  const clock = useClock();
  const note = useTimeZoneNote();
  return (
    <Field
      label={label}
      tag={tag}
      error={error}
      help={joined(help, note([value ? Date.parse(value) : undefined]))}
    >
      {(control) => (
        <input
          {...control}
          type="datetime-local"
          readOnly={readOnly}
          value={toLocalInput(value, clock)}
          onChange={({ target }) => onChange(fromLocalInput(target.value, clock))}
          className={clsx(textClass, "sm:max-w-64")}
        />
      )}
    </Field>
  );
}
