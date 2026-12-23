import { Braces, ListPlus, Plus, X } from "lucide-react";
import { useTranslation } from "react-i18next";

import { Button, IconButton } from "../components/button.tsx";
import { controlClass, Field, TextField } from "../components/field.tsx";
import { Segments } from "../components/segments.tsx";
import { Select } from "../components/select.tsx";
import {
  emptyDetail,
  fieldLabel,
  readDetails,
  type Detail,
  type DetailProblem,
  type Details,
} from "./details.ts";

interface DetailsEditorProps {
  details: Details;
  /** Marks what is missing once the member has tried to send. */
  checked: boolean;
  onChange: (details: Details) => void;
}

const kinds = ["text", "number", "boolean"] as const;

export function DetailsEditor({ details, checked, onChange }: DetailsEditorProps) {
  const { t } = useTranslation();
  const result = readDetails(details);
  const problems = checked && result.status === "incomplete" ? result.problems : undefined;

  if (details.mode === "json") {
    return (
      <div className="grid gap-3">
        <Field
          label={t("activity.details.json")}
          error={
            checked && result.status === "invalidJson"
              ? t("activity.details.problem.json")
              : undefined
          }
        >
          {(control) => (
            <textarea
              {...control}
              rows={6}
              spellCheck={false}
              autoCapitalize="off"
              value={details.text}
              onChange={({ target }) => onChange({ mode: "json", text: target.value })}
              className={`${controlClass} h-auto! py-2`}
            />
          )}
        </Field>
        <div className="-ml-3.5">
          <Button
            variant="quiet"
            icon={<ListPlus aria-hidden />}
            onClick={() => onChange({ mode: "fields", rows: [emptyDetail()] })}
          >
            {t("activity.details.asFields")}
          </Button>
        </div>
      </div>
    );
  }

  const { rows } = details;
  const known = rows.length > 0 && rows.every((row) => row.known);
  const setRows = (next: readonly Detail[]) => onChange({ mode: "fields", rows: next });
  return (
    <fieldset className="grid min-w-0 grid-cols-1 gap-4">
      <legend className="mb-1 font-medium">{t("activity.details.title")}</legend>
      <p className="text-muted text-pretty">
        {t(
          rows.length
            ? known
              ? "activity.details.known"
              : "activity.details.unknown"
            : "activity.details.nothing",
        )}
      </p>
      {rows.map((row) => (
        <DetailRow
          key={row.id}
          row={row}
          problem={problems?.get(row.id)}
          onChange={(change) =>
            setRows(rows.map((other) => (other === row ? { ...row, ...change } : other)))
          }
          onRemove={() => setRows(rows.filter((other) => other !== row))}
        />
      ))}
      <div className="-ml-3.5 flex flex-wrap">
        <Button
          variant="quiet"
          icon={<Plus aria-hidden />}
          onClick={() => setRows([...rows, emptyDetail()])}
        >
          {t("activity.details.add")}
        </Button>
        <Button
          variant="quiet"
          icon={<Braces aria-hidden />}
          onClick={() => {
            const text = result.status === "ready" ? result.value : {};
            onChange({ mode: "json", text: JSON.stringify(text, null, 2) });
          }}
        >
          {t("activity.details.asJson")}
        </Button>
      </div>
    </fieldset>
  );
}

interface DetailRowProps {
  row: Detail;
  problem: DetailProblem | undefined;
  onChange: (change: Partial<Detail>) => void;
  onRemove: () => void;
}

function DetailRow({ row, problem, onChange, onRemove }: DetailRowProps) {
  const { t } = useTranslation();
  const { name, kind, known } = row;
  const message = problem && t(`activity.details.problem.${problem}`);
  const nameProblem = problem === "name" || problem === "duplicate";
  const label = known ? fieldLabel(name) : t("activity.details.value");
  const remove = (
    <IconButton
      label={
        name.trim()
          ? t("activity.details.remove", { name: known ? label : name })
          : t("activity.details.removeUnnamed")
      }
      onClick={onRemove}
    >
      <X aria-hidden />
    </IconButton>
  );
  const value = (
    <DetailValue
      row={row}
      label={label}
      error={nameProblem ? undefined : message}
      onChange={(next) => onChange({ value: next })}
    />
  );

  if (known) {
    return (
      <div className="flex items-start gap-2">
        <div className="min-w-0 flex-1">{value}</div>
        <div className="mt-6.5">{remove}</div>
      </div>
    );
  }
  return (
    <div className="bg-mist grid gap-4 rounded-xl p-4 pt-3">
      <div className="flex items-start gap-2">
        <div className="min-w-0 flex-1">
          <TextField
            label={t("activity.details.name")}
            value={name}
            autoComplete="off"
            autoCapitalize="off"
            spellCheck={false}
            error={nameProblem ? message : undefined}
            onChange={({ target }) => onChange({ name: target.value })}
          />
        </div>
        <div className="mt-6.5">{remove}</div>
      </div>
      <div className="grid items-start gap-4 sm:grid-cols-[9rem_minmax(0,1fr)]">
        <Field label={t("activity.details.kind")}>
          {(control) => (
            <Select
              {...control}
              value={kind}
              onChange={({ target }) => {
                const next = kinds.find((option) => option === target.value);
                if (next) onChange({ kind: next, value: "" });
              }}
            >
              {kinds.map((option) => (
                <option key={option} value={option}>
                  {t(`activity.details.kinds.${option}`)}
                </option>
              ))}
            </Select>
          )}
        </Field>
        {value}
      </div>
    </div>
  );
}

interface DetailValueProps {
  row: Detail;
  label: string;
  error: string | undefined;
  onChange: (value: string) => void;
}

function DetailValue({ row, label, error, onChange }: DetailValueProps) {
  const { t } = useTranslation();
  if (row.kind === "boolean") {
    return (
      <div className="grid gap-1.5">
        <span aria-hidden className="font-medium">
          {label}
        </span>
        <Segments
          label={label}
          value={row.value}
          onChange={onChange}
          options={[
            { value: "yes", label: t("common.yes") },
            { value: "no", label: t("common.no") },
          ]}
        />
        {error && <p className="text-danger">{error}</p>}
      </div>
    );
  }
  return (
    <TextField
      label={label}
      type={row.kind === "number" ? "number" : "text"}
      step="any"
      value={row.value}
      autoComplete="off"
      error={error}
      onChange={({ target }) => onChange(target.value)}
    />
  );
}
