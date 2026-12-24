import type { Field as FieldDefinition, PageEntry } from "@pakshi/staff";
import { ArrowDown, ArrowUp, X } from "lucide-react";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { z } from "zod/mini";

import { IconButton } from "../components/button.tsx";
import { controlClass, Field } from "../components/field.tsx";
import { useSearchInput } from "../components/search-box.tsx";
import { Segments } from "../components/segments.tsx";
import { Select } from "../components/select.tsx";
import { fieldLabel } from "../content/entries.ts";
import { InputField } from "../content/fields.tsx";
import { decode, encode, type Input } from "../content/inputs.ts";
import { ScopeProvider } from "../content/scope.ts";
import { timeZoneName } from "../format.ts";
import { useLocale } from "../i18n/index.ts";
import { PageReference } from "./reference-field.tsx";
import {
  mainMoment,
  methodOf,
  methodsFor,
  orderOf,
  startCondition,
  type Condition,
  type Method,
  type PageView,
  type Span,
} from "./view.ts";

interface ToolbarProps {
  page: PageEntry;
  view: PageView;
  onChange: (view: PageView) => void;
}

export function Toolbar({ page, view, onChange }: ToolbarProps) {
  const { t } = useTranslation();
  const { where = {} } = view;
  const { fields, sorts } = page;
  // A list can also filter by the details that every row has, which no control here edits.
  const filters = page.filters.filter((name) => Object.hasOwn(fields, name));
  const { sort, order } = orderOf(page, view);
  const moment = mainMoment(page);
  const shown = moment === undefined ? undefined : where[moment];
  const span = shown && "days" in shown ? shown.days : "any";

  function filter(name: string, condition: Condition | undefined) {
    const { [name]: _replaced, ...others } = where;
    const next = condition ? { ...where, [name]: condition } : others;
    onChange({ ...view, where: Object.keys(next).length ? next : undefined });
  }

  return (
    <div className="grid grid-cols-[minmax(0,1fr)] gap-4">
      {moment !== undefined && (
        <div className="grid gap-1.5">
          <Segments<Span | "any">
            label={fieldLabel(moment, fields[moment])}
            value={span}
            onChange={(next) => {
              const { [moment]: _replaced, ...others } = where;
              // Staff read a day in the order it happens.
              if (next === "any") onChange({ where: others });
              else onChange({ where: { ...others, [moment]: { days: next } }, sort: moment });
            }}
            options={[
              { value: "any", label: t("records.anyDay") },
              { value: "upcoming", label: t("records.method.upcoming") },
              { value: "today", label: t("records.method.today") },
              { value: "tomorrow", label: t("records.method.tomorrow") },
              { value: "week", label: t("records.method.week") },
            ]}
          />
          {span !== "any" && <TimeZone />}
        </div>
      )}
      {Object.entries(where).map(([name, condition]) => {
        const field = Object.hasOwn(fields, name) ? fields[name] : undefined;
        if (!field || (name === moment && span !== "any")) return null;
        return (
          <FilterRow
            key={`${name} ${methodOf(condition)}`}
            name={name}
            field={field}
            condition={condition}
            onChange={(next) => filter(name, next)}
          />
        );
      })}
      <div className="grid items-end gap-4 sm:grid-cols-2">
        {filters.length > 0 && (
          <Field label={t("records.addFilter")}>
            {(control) => (
              <Select
                {...control}
                value=""
                onChange={({ target }) => {
                  const [method] = methodsFor(fields[target.value] ?? { type: "text" });
                  if (target.value && method) filter(target.value, startCondition(method));
                }}
              >
                <option value="">{t("records.chooseField")}</option>
                {filters
                  .filter((name) => !Object.hasOwn(where, name))
                  .map((name) => (
                    <option key={name} value={name}>
                      {fieldLabel(name, fields[name])}
                    </option>
                  ))}
              </Select>
            )}
          </Field>
        )}
        {sort !== undefined && (
          <div className="flex items-end gap-1">
            <div className="min-w-0 flex-1">
              <Field label={t("records.sort")}>
                {(control) => (
                  <Select
                    {...control}
                    value={sort}
                    onChange={({ target }) => onChange({ where: view.where, sort: target.value })}
                  >
                    {sorts.map((name) => (
                      <option key={name} value={name}>
                        {name === "createdAt" || name === "updatedAt"
                          ? t(`records.${name}`)
                          : fieldLabel(name, fields[name])}
                      </option>
                    ))}
                  </Select>
                )}
              </Field>
            </div>
            <IconButton
              label={t(order === "asc" ? "records.ascending" : "records.descending")}
              onClick={() => onChange({ ...view, sort, order: order === "asc" ? "desc" : "asc" })}
            >
              {order === "asc" ? <ArrowUp aria-hidden /> : <ArrowDown aria-hidden />}
            </IconButton>
          </div>
        )}
      </div>
    </div>
  );
}

function TimeZone() {
  const { t } = useTranslation();
  const locale = useLocale();
  return (
    <p className="text-muted text-sm">{t("content.timeZone", { zone: timeZoneName(locale) })}</p>
  );
}

interface FilterRowProps {
  name: string;
  field: FieldDefinition;
  condition: Condition;
  onChange: (condition: Condition | undefined) => void;
}

function FilterRow({ name, field, condition, onChange }: FilterRowProps) {
  const { t } = useTranslation();
  const label = fieldLabel(name, field);
  const method = methodOf(condition);
  return (
    <fieldset
      aria-label={label}
      className="flex min-w-0 flex-wrap items-start gap-x-2 gap-y-3 sm:flex-nowrap"
    >
      <div className="min-w-0 flex-1 basis-40">
        <Field label={label}>
          {(control) => (
            <Select
              {...control}
              value={method}
              onChange={({ target }) => {
                const next = methodsFor(field).find((option) => option === target.value);
                if (next) onChange(startCondition(next));
              }}
            >
              {methodsFor(field).map((option: Method) => (
                <option key={option} value={option}>
                  {t(`records.method.${option}`)}
                </option>
              ))}
            </Select>
          )}
        </Field>
      </div>
      <div className="order-last min-w-0 flex-1 basis-full empty:hidden sm:order-none sm:basis-60">
        <Value name={name} field={field} condition={condition} onChange={onChange} />
      </div>
      <div className="pt-6.5">
        <IconButton
          label={t("records.removeFilter", { field: label })}
          onClick={() => onChange(undefined)}
        >
          <X aria-hidden />
        </IconButton>
      </div>
    </fieldset>
  );
}

function Value({ name, field, condition, onChange }: FilterRowProps) {
  if ("contains" in condition)
    return <TextValue text={condition.contains} onChange={(contains) => onChange({ contains })} />;
  if ("is" in condition)
    return methodOf(condition) === "is" ? (
      <PlainValue
        name={name}
        field={field}
        value={condition.is}
        onChange={(is) => onChange({ is })}
      />
    ) : null;
  if ("empty" in condition) return null;
  // A day starts at a different moment for staff in another time zone.
  const zoned = field.type === "datetime";
  if ("days" in condition)
    return (
      zoned && (
        <div className="sm:pt-8">
          <TimeZone />
        </div>
      )
    );
  return (
    <div className="grid gap-1.5">
      <DayRange range={condition} onChange={onChange} />
      {zoned && <TimeZone />}
    </div>
  );
}

function TextValue({ text, onChange }: { text: string; onChange: (text: string) => void }) {
  const { t } = useTranslation();
  const input = useSearchInput(text, onChange);
  return (
    <Field label={t("records.value")}>
      {(control) => (
        <input
          {...control}
          autoComplete="off"
          value={input.value}
          onChange={({ target }) => input.onChange(target.value)}
          className={controlClass}
        />
      )}
    </Field>
  );
}

type Plain = string | number | boolean;
const Plain = z.catch(z.union([z.string(), z.number(), z.boolean()]), "");

interface PlainValueProps {
  name: string;
  field: FieldDefinition;
  value: Plain;
  onChange: (value: Plain) => void;
}

function PlainValue({ name, field, value, onChange }: PlainValueProps) {
  const { t } = useTranslation();
  const locale = useLocale();
  // The address holds a finished value, so what staff are still typing stays here.
  const [input, setInput] = useState<Input | undefined>(
    () =>
      decode({ [name]: { ...field, required: false } }, value === "" ? {} : { [name]: value })[
        name
      ],
  );
  if (!input) return null;
  return (
    <ScopeProvider
      value={{
        area: "records",
        Reference: PageReference,
        locale,
        readOnly: false,
        problems: new Map(),
        attempt: 0,
        source: undefined,
      }}
    >
      <InputField
        label={t("records.value")}
        path={name}
        input={input}
        onChange={(amend) => {
          const next = amend(input);
          setInput(next);
          const encoded = encode({ [name]: next })[name];
          onChange(Plain.parse(Array.isArray(encoded) ? encoded[0] : encoded));
        }}
      />
    </ScopeProvider>
  );
}

interface DayRangeProps {
  range: { from?: string | undefined; to?: string | undefined };
  onChange: (range: DayRangeProps["range"]) => void;
}

function DayRange({ range, onChange }: DayRangeProps) {
  const { t } = useTranslation();
  return (
    <div className="grid grid-cols-2 gap-2">
      {(["from", "to"] as const).map((end) => (
        <Field key={end} label={t(`records.${end}`)}>
          {(control) => (
            <input
              {...control}
              type="date"
              value={range[end] ?? ""}
              onChange={({ target }) => onChange({ ...range, [end]: target.value || undefined })}
              className={controlClass}
            />
          )}
        </Field>
      ))}
    </div>
  );
}
