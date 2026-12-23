import { fileTypes } from "@pakshi/staff";
import { useId } from "react";
import { useTranslation } from "react-i18next";

import { Checkbox } from "../components/checkbox.tsx";
import { Field } from "../components/field.tsx";
import { Select } from "../components/select.tsx";
import { formatBytes } from "../format.ts";
import { useLocale } from "../i18n/index.ts";
import { fileTypeNames, sizeChoices } from "./files.ts";
import type { QuestionRow } from "./rows.ts";

type Limits = Pick<QuestionRow, "accept" | "maxBytes">;

interface FileFieldsProps extends Limits {
  error: string | undefined;
  onChange: (limits: Limits) => void;
}

export function FileFields({ accept, maxBytes, error, onChange }: FileFieldsProps) {
  const { t } = useTranslation();
  const locale = useLocale();
  const id = useId();
  return (
    <div className="grid gap-6">
      <p className="text-muted text-pretty">{t("forms.field.fileHelp")}</p>
      <div className="grid items-start gap-6 sm:grid-cols-2 sm:gap-4">
        <fieldset aria-describedby={error ? `${id}-error` : undefined}>
          <legend className="mb-2.5 font-medium">{t("forms.field.fileTypes")}</legend>
          <div className="grid max-w-56 grid-cols-2 gap-3">
            {fileTypes.map((type) => (
              <Checkbox
                key={type}
                label={fileTypeNames[type]}
                checked={accept.includes(type)}
                invalid={error !== undefined}
                onChange={(checked) =>
                  onChange({
                    accept: checked ? [...accept, type] : accept.filter((name) => name !== type),
                    maxBytes,
                  })
                }
              />
            ))}
          </div>
          {error && (
            <p id={`${id}-error`} className="text-danger mt-2 text-pretty">
              {error}
            </p>
          )}
        </fieldset>
        <Field label={t("forms.field.maxBytes")}>
          {(control) => (
            <Select
              {...control}
              value={maxBytes}
              onChange={({ target }) => onChange({ accept, maxBytes: Number(target.value) })}
            >
              {sizeChoices(maxBytes).map((size) => (
                <option key={size} value={size}>
                  {formatBytes(size, locale)}
                </option>
              ))}
            </Select>
          )}
        </Field>
      </div>
    </div>
  );
}
