import type { StaffCollection } from "@pakshi/staff";
import { useTranslation } from "react-i18next";

import { Field } from "../components/field.tsx";
import { Select } from "../components/select.tsx";
import { fieldLabel } from "../content/entries.ts";
import { InputField } from "../content/fields.tsx";
import { blankInputs, type Input } from "../content/inputs.ts";
import { ScopeProvider } from "../content/scope.ts";
import { useLocale } from "../i18n/index.ts";
import { RecordReference } from "./reference-field.tsx";

export interface Filter {
  name: string;
  input: Input;
}

/** Kinds of field that hold one plain value. */
const filterable = new Set([
  "text",
  "select",
  "integer",
  "number",
  "money",
  "boolean",
  "date",
  "datetime",
  "reference",
]);

interface FilterFieldsProps {
  collection: StaffCollection;
  filter: Filter | undefined;
  onChange: (filter: Filter | undefined) => void;
}

export function FilterFields({ collection: { fields }, filter, onChange }: FilterFieldsProps) {
  const { t } = useTranslation();
  const locale = useLocale();
  const names = Object.entries(fields).flatMap(([name, field]) =>
    filterable.has(field.type) && !(field.type === "reference" && field.many) ? [name] : [],
  );
  if (!names.length) return null;
  return (
    <div className="grid items-start gap-4 sm:grid-cols-2">
      <Field label={t("records.filter")}>
        {(control) => (
          <Select
            {...control}
            value={filter?.name ?? ""}
            onChange={({ target: { value: name } }) => {
              const input = blankInputs(fields)[name];
              onChange(input && { name, input });
            }}
          >
            <option value="">{t("records.all")}</option>
            {names.map((name) => (
              <option key={name} value={name}>
                {fieldLabel(name, fields[name])}
              </option>
            ))}
          </Select>
        )}
      </Field>
      {filter && (
        <ScopeProvider
          value={{
            area: "records",
            Reference: RecordReference,
            locale,
            readOnly: false,
            problems: new Map(),
            attempt: 0,
            source: undefined,
          }}
        >
          <InputField
            label={
              filter.input.type === "date" || filter.input.type === "datetime"
                ? t("records.from")
                : t("records.is")
            }
            path="filter"
            input={filter.input}
            onChange={(amend) => onChange({ ...filter, input: amend(filter.input) })}
          />
        </ScopeProvider>
      )}
    </div>
  );
}
