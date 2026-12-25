import {
  decimalsOf,
  wireDate,
  wireMoney,
  type FieldDefinition,
  type Fields,
  type Json,
} from "@repo/definition";
import clsx from "clsx";
import { lazy, Suspense, useId, useState } from "react";
import { useTranslation } from "react-i18next";

import { Checkbox } from "../components/checkbox.tsx";
import { controlClass, Field } from "../components/field.tsx";
import { Select } from "../components/select.tsx";
import { fromLocalInput, isElsewhere, timeZoneName, toLocalInput } from "../format/clock.ts";
import { formatDay } from "../format/dates.ts";
import { useNow } from "../format/now.ts";
import { useClock, useCollection, useSite } from "../shell/site.ts";
import { nameOf } from "./describe.ts";
import { useEditing, useProblem } from "./editing.ts";
import { FileField, ImageField, TranscriptField } from "./files.tsx";
import { ItemsField } from "./items.tsx";
import { ReferenceField } from "./reference.tsx";
import { Show } from "./show.tsx";
import {
  readBoolean,
  readMoment,
  readMoney,
  readNumber,
  readText,
  readTexts,
  type Values,
} from "./values.ts";

const RichTextField = lazy(async () => ({
  default: (await import("./rich-text.tsx")).RichTextField,
}));

interface FieldListProps {
  fields: Fields;
  values: Values;
  /** Where these fields are, such as "sections.2.". */
  prefix?: string;
  onChange: (name: string, value: Json) => void;
}

/** Every field of an entry, a record, an item or an action, to be filled in. */
export const FieldList = ({ fields, values, prefix = "", onChange }: FieldListProps) => (
  <div className="grid grid-cols-1 gap-6">
    {Object.entries(fields).map(([name, field]) => (
      <Edit
        key={name}
        name={name}
        field={field}
        path={prefix + name}
        value={values[name]}
        onChange={(value) => onChange(name, value)}
      />
    ))}
  </div>
);

export interface EditProps<Kind extends FieldDefinition["kind"] = FieldDefinition["kind"]> {
  name: string;
  field: Extract<FieldDefinition, { kind: Kind }>;
  path: string;
  value: Json | undefined;
  onChange: (value: Json) => void;
}

function Edit(props: EditProps) {
  const { t } = useTranslation();
  const { titles } = useEditing();
  const { name, field, value } = props;
  if (field.kind === "privateLink" || ("readOnly" in field && field.readOnly))
    return (
      <div className="grid gap-1.5">
        <p className="font-medium">{nameOf(name, field)}</p>
        <div className="bg-wash rounded-lg px-3 py-2">
          <Show field={field} value={value} titles={titles} />
        </div>
        <p className="text-muted text-sm">{t("fields.fixed")}</p>
      </div>
    );
  switch (field.kind) {
    case "text":
      return <TextEdit {...props} field={field} />;
    case "slug":
      return <SlugEdit {...props} field={field} />;
    case "number":
      return <NumberEdit {...props} field={field} />;
    case "money":
      return <MoneyEdit {...props} field={field} />;
    case "boolean":
      return <BooleanEdit {...props} field={field} />;
    case "date":
      return <DateEdit {...props} field={field} />;
    case "datetime":
      return <MomentEdit {...props} field={field} />;
    case "select":
      return <SelectEdit {...props} field={field} />;
    case "reference":
      return <ReferenceField {...props} field={field} />;
    case "image":
      return <ImageField {...props} field={field} />;
    case "file":
      return <FileField {...props} field={field} />;
    case "transcript":
      return <TranscriptField {...props} field={field} />;
    case "list":
    case "blocks":
      return <ItemsField {...props} field={field} />;
    case "richText":
      return (
        <Suspense fallback={<div className="bg-wash h-48 rounded-lg" />}>
          <RichTextField {...props} field={field} />
        </Suspense>
      );
  }
}

/** The label, the help and the problem of a field, in the same place for all of them. */
export function useFrame({ name, field, path, value }: Omit<EditProps, "onChange">) {
  const { t } = useTranslation();
  const error = useProblem(path, value);
  const isOptional = "optional" in field && field.optional === true;
  return {
    label: nameOf(name, field),
    tag: isOptional ? t("fields.optional") : undefined,
    help: "help" in field ? field.help : undefined,
    error,
  };
}

function TextEdit(props: EditProps<"text">) {
  const { field, onChange } = props;
  const { t } = useTranslation();
  const { language, readOnly } = useEditing();
  const frame = useFrame(props);
  const text = readText(props.value) ?? "";
  const { multiline = false, format, maxLength } = field;
  const left = maxLength === undefined ? undefined : maxLength - text.length;
  const isClose = left !== undefined && left <= Math.max(20, (maxLength ?? 0) * 0.15);
  const isTooLong = left !== undefined && left < 0;
  return (
    <Field
      {...frame}
      tag={
        isClose ? (
          <span className={isTooLong ? "text-danger" : undefined}>
            {t(isTooLong ? "fields.tooLong" : "fields.left", { count: Math.abs(left) })}
          </span>
        ) : (
          frame.tag
        )
      }
    >
      {(control) => {
        const shared = {
          ...control,
          value: text,
          readOnly,
          dir: "auto",
          ...(!format && { lang: language }),
        };
        const change = (next: string) => onChange(next === "" ? null : next);
        return multiline ? (
          <textarea
            {...shared}
            rows={3}
            onChange={({ target }) => change(target.value)}
            className={clsx(controlClass, "field-sizing-content h-auto min-h-22 py-2.5 lg:h-auto")}
          />
        ) : (
          <input
            {...shared}
            type={format === "phone" ? "tel" : (format ?? "text")}
            onChange={({ target }) => change(target.value)}
            className={controlClass}
          />
        );
      }}
    </Field>
  );
}

function SlugEdit(props: EditProps<"slug">) {
  const { t } = useTranslation();
  const { readOnly, collection, language } = useEditing();
  const { address } = useSite();
  const path = useCollection(collection)?.path ?? "";
  const [before] = path.replace("$language", language).split("$");
  const frame = useFrame(props);
  return (
    <Field
      {...frame}
      label={props.field.label ?? t("fields.address")}
      help={t("fields.addressHelp")}
    >
      {(control) => (
        <div className="flex flex-wrap items-center gap-x-1.5 gap-y-1">
          {path && (
            <span className="text-muted wrap-anywhere">{new URL(address).host + before}</span>
          )}
          <input
            {...control}
            value={readText(props.value) ?? ""}
            readOnly={readOnly}
            autoCapitalize="none"
            spellCheck={false}
            placeholder={t("fields.addressFollows")}
            onChange={({ target }) =>
              props.onChange(target.value === "" ? null : target.value.replaceAll(/\s+/gu, "-"))
            }
            className={`${controlClass} min-w-48 flex-1`}
          />
        </div>
      )}
    </Field>
  );
}

/** "12,5" and "12.5" are the same number, whatever the language is. */
const parseNumber = (text: string) => {
  const number = Number(text.replaceAll(/\s/gu, "").replace(",", "."));
  return text.trim() === "" || Number.isNaN(number) ? undefined : number;
};

/** Keeps what somebody types until it is a number. */
function useNumberText(value: number | undefined, onChange: (number: number | null) => void) {
  const [typed, setTyped] = useState<string>();
  const text = typed !== undefined && parseNumber(typed) === value ? typed : undefined;
  const isWrong = typed !== undefined && typed.trim() !== "" && parseNumber(typed) === undefined;
  return {
    isWrong,
    text: isWrong ? typed : (text ?? value?.toString() ?? ""),
    type: (next: string) => {
      setTyped(next);
      onChange(parseNumber(next) ?? null);
    },
  };
}

function NumberEdit(props: EditProps<"number">) {
  const { t } = useTranslation();
  const { readOnly } = useEditing();
  const frame = useFrame(props);
  const { decimals = 0 } = props.field;
  const { text, type, isWrong } = useNumberText(readNumber(props.value), props.onChange);
  return (
    <Field {...frame} error={isWrong ? t("fields.notANumber") : frame.error}>
      {(control) => (
        <input
          {...control}
          inputMode={decimals ? "decimal" : "numeric"}
          autoComplete="off"
          value={text}
          readOnly={readOnly}
          onChange={({ target }) => type(target.value)}
          className={clsx(controlClass, "max-w-44")}
        />
      )}
    </Field>
  );
}

function MoneyEdit(props: EditProps<"money">) {
  const { t } = useTranslation();
  const { readOnly } = useEditing();
  const frame = useFrame(props);
  const { currency } = props.field;
  const unit = 10 ** decimalsOf(currency);
  const money = readMoney(props.value);
  const { text, type, isWrong } = useNumberText(money && money[0] / unit, (amount) =>
    props.onChange(amount === null ? null : wireMoney(Math.round(amount * unit), currency)),
  );
  return (
    <Field {...frame} error={isWrong ? t("fields.notANumber") : frame.error}>
      {(control) => (
        <div className="relative max-w-44">
          <input
            {...control}
            inputMode="decimal"
            autoComplete="off"
            value={text}
            readOnly={readOnly}
            onChange={({ target }) => type(target.value)}
            className={clsx(controlClass, "pr-14")}
          />
          <span
            aria-hidden
            className="text-muted pointer-events-none absolute inset-y-0 right-3 flex items-center"
          >
            {currency}
          </span>
        </div>
      )}
    </Field>
  );
}

function BooleanEdit(props: EditProps<"boolean">) {
  const { readOnly } = useEditing();
  const { label, help, error } = useFrame(props);
  return (
    <Checkbox
      label={label}
      help={help}
      checked={readBoolean(props.value) ?? props.field.default ?? false}
      disabled={readOnly}
      invalid={error !== undefined}
      onChange={props.onChange}
    />
  );
}

function DateEdit(props: EditProps<"date">) {
  const { t } = useTranslation();
  const { readOnly, days = [] } = useEditing();
  const { locale } = useClock();
  const chosen = readText(props.value);
  return (
    <Field {...useFrame(props)}>
      {(control) => (
        <div className="grid gap-2">
          {days.length > 0 && (
            <fieldset aria-label={t("fields.fromRecord")} className="flex flex-wrap gap-2">
              {days.map((day) => (
                <button
                  key={day}
                  type="button"
                  aria-pressed={day === chosen}
                  onClick={() => props.onChange(day)}
                  className="ring-control/50 hover:bg-wash aria-pressed:bg-accent-wash aria-pressed:text-accent aria-pressed:ring-accent min-h-11 rounded-lg px-3 ring-1 transition-colors duration-150 ring-inset aria-pressed:font-medium aria-pressed:ring-2 lg:min-h-9"
                >
                  {formatDay(day, locale)}
                </button>
              ))}
            </fieldset>
          )}
          <input
            {...control}
            type="date"
            value={chosen ?? ""}
            readOnly={readOnly}
            onChange={({ target }) => props.onChange(target.value || null)}
            className={clsx(controlClass, "max-w-56")}
          />
        </div>
      )}
    </Field>
  );
}

/** Says whose clock a time is on, for somebody who is in another place than the site. */
export function useZoneNote(time: number | undefined) {
  const { t } = useTranslation();
  const clock = useClock();
  const now = useNow();
  return isElsewhere(time ?? now, clock)
    ? t("fields.zone", { zone: timeZoneName(clock) })
    : undefined;
}

function MomentEdit(props: EditProps<"datetime">) {
  const { readOnly } = useEditing();
  const clock = useClock();
  const frame = useFrame(props);
  const time = readMoment(props.value);
  const note = useZoneNote(time);
  return (
    <Field {...frame} help={[frame.help, note].filter(Boolean).join(" ")}>
      {(control) => (
        <input
          {...control}
          type="datetime-local"
          value={time === undefined ? "" : toLocalInput(time, clock)}
          readOnly={readOnly}
          onChange={({ target }) => {
            const next = fromLocalInput(target.value, clock);
            props.onChange(next === undefined ? null : wireDate(new Date(next)));
          }}
          className={clsx(controlClass, "max-w-64")}
        />
      )}
    </Field>
  );
}

function SelectEdit(props: EditProps<"select">) {
  const { t } = useTranslation();
  const { readOnly } = useEditing();
  const { field, value, onChange } = props;
  const frame = useFrame(props);
  const id = useId();
  const chosen = readText(value) ?? "";
  if (field.many) {
    const ticked = readTexts(value);
    return (
      <fieldset aria-describedby={frame.error ? id : undefined} className="grid gap-2.5">
        <legend className="mb-2 flex w-full justify-between gap-3 font-medium">
          {frame.label}
          {frame.tag && <span className="text-muted text-sm font-normal">{frame.tag}</span>}
        </legend>
        {field.options.map((option) => (
          <Checkbox
            key={option}
            label={option}
            checked={ticked.includes(option)}
            disabled={readOnly}
            invalid={frame.error !== undefined}
            onChange={(isOn) =>
              onChange(
                field.options.filter((one) => (one === option ? isOn : ticked.includes(one))),
              )
            }
          />
        ))}
        {(frame.error ?? frame.help) && (
          <p id={id} className={clsx("text-sm", frame.error ? "text-danger" : "text-muted")}>
            {frame.error ?? frame.help}
          </p>
        )}
      </fieldset>
    );
  }
  const isGone = chosen !== "" && !field.options.includes(chosen);
  return (
    <Field {...frame}>
      {(control) => (
        <div className="max-w-80">
          <Select
            {...control}
            value={chosen}
            disabled={readOnly}
            onChange={({ target }) => onChange(target.value || null)}
          >
            {(chosen === "" || field.optional) && <option value="">{t("fields.choose")}</option>}
            {isGone && <option value={chosen}>{chosen}</option>}
            {field.options.map((option) => (
              <option key={option}>{option}</option>
            ))}
          </Select>
        </div>
      )}
    </Field>
  );
}
