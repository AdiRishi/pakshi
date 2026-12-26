import { type FieldDefinition, type Fields } from "@repo/definition";
import { dayText } from "@repo/definition/values";
import { wireDate, type Json } from "@repo/definition/wire";
import clsx from "clsx";
import { lazy, Suspense, useId, type ReactNode } from "react";
import { useTranslation } from "react-i18next";

import { Checkbox } from "../components/checkbox.tsx";
import { controlClass, Field } from "../components/field.tsx";
import { Select } from "../components/select.tsx";
import { fromLocalInput, isElsewhere, timeZoneName, toLocalInput } from "../format/clock.ts";
import { useNow } from "../format/now.ts";
import { AmountInput } from "../money/amount-input.tsx";
import { loadPart } from "../shell/part.ts";
import { useClock, useCollection, useSite } from "../shell/site.ts";
import type { Change } from "./change.ts";
import { nameOf } from "./describe.ts";
import { useEditing, useProblem } from "./editing.ts";
import { FileField, ImageField } from "./files.tsx";
import { ItemsField } from "./items.tsx";
import { ReferenceField } from "./reference.tsx";
import { Show } from "./show.tsx";
import { TranscriptField } from "./transcript.tsx";
import { useDecimal } from "./use-decimal.ts";
import {
  readAmount,
  readBoolean,
  readMoment,
  readNumber,
  readText,
  readTexts,
  type Values,
} from "./values.ts";

const RichTextField = lazy(async () => ({
  default: (await loadPart(() => import("./rich-text.tsx"))).RichTextField,
}));

interface FieldListProps {
  fields: Fields;
  values: Values;
  /** Where these fields are, such as "sections.2.". */
  prefix?: string;
  onChange: (name: string, change: Change) => void;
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
        beside={values}
        onChange={(change) => onChange(name, change)}
      />
    ))}
  </div>
);

export interface EditProps<Kind extends FieldDefinition["kind"] = FieldDefinition["kind"]> {
  name: string;
  field: Extract<FieldDefinition, { kind: Kind }>;
  path: string;
  value: Json | undefined;
  onChange: (change: Change) => void;
}

/** For a field that is made from another one, the values of all fields around it. */
export type EditPropsBeside<Kind extends FieldDefinition["kind"] = FieldDefinition["kind"]> =
  EditProps<Kind> & { beside: Values };

interface FixedProps {
  label: string;
  why: string;
  children: ReactNode;
}

/** A value among the others that nobody can change here. */
export const Fixed = ({ label, why, children }: FixedProps) => (
  <div className="grid gap-1.5">
    <p className="font-medium">{label}</p>
    <div className="bg-wash rounded-lg px-3 py-2">{children}</div>
    <p className="text-muted-foreground text-sm text-pretty">{why}</p>
  </div>
);

function Edit({ beside, ...props }: EditPropsBeside) {
  const { t } = useTranslation();
  const { titles } = useEditing();
  const { name, field, value } = props;
  if (field.kind === "privateLink" || ("staff" in field && field.staff === "read"))
    return (
      <Fixed
        label={nameOf(name, field)}
        why={t("changeNeeds" in field && field.changeNeeds ? "fields.notYourRole" : "fields.fixed")}
      >
        <Show field={field} value={value} titles={titles} />
      </Fixed>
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
    case "time":
      return <TimeEdit {...props} field={field} />;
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
      return <TranscriptField {...props} field={field} beside={beside} />;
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
export function useFrame({ name, field, path }: Pick<EditProps, "name" | "field" | "path">) {
  const { t } = useTranslation();
  const error = useProblem(path);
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
            <span className="text-muted-foreground wrap-anywhere">
              {new URL(address).host + before}
            </span>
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

function NumberEdit(props: EditProps<"number">) {
  const { readOnly } = useEditing();
  const frame = useFrame(props);
  const { decimals = 0 } = props.field;
  const value = readNumber(props.value);
  const { problem = frame.error, input } = useDecimal({
    value: value === undefined ? undefined : Math.round(value * 10 ** decimals),
    decimals,
    write: (units) => String(units / 10 ** decimals),
    onRead: (units) => props.onChange(units == null ? null : units / 10 ** decimals),
  });
  return (
    <Field {...frame} error={problem}>
      {(control) => (
        <input {...control} {...input} readOnly={readOnly} className={`${controlClass} max-w-44`} />
      )}
    </Field>
  );
}

function MoneyEdit(props: EditProps<"money">) {
  const { readOnly } = useEditing();
  return (
    <AmountInput
      {...useFrame(props)}
      currency={props.field.currency}
      value={readAmount(props.value)}
      onChange={(amount) => props.onChange(amount ?? null)}
      readOnly={readOnly}
    />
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
                  {dayText(day, locale)}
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

function TimeEdit(props: EditProps<"time">) {
  const { readOnly } = useEditing();
  return (
    <Field {...useFrame(props)}>
      {(control) => (
        <input
          {...control}
          type="time"
          value={readText(props.value) ?? ""}
          readOnly={readOnly}
          onChange={({ target }) => props.onChange(target.value || null)}
          className={clsx(controlClass, "max-w-40")}
        />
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
    const isFull = ticked.length >= (field.max ?? Infinity);
    return (
      <fieldset aria-describedby={frame.error ? id : undefined} className="grid gap-2.5">
        <legend className="mb-2 flex w-full justify-between gap-3 font-medium">
          {frame.label}
          {frame.tag && (
            <span className="text-muted-foreground text-sm font-normal">{frame.tag}</span>
          )}
        </legend>
        {field.options.map((option) => (
          <Checkbox
            key={option}
            label={option}
            checked={ticked.includes(option)}
            disabled={readOnly || (isFull && !ticked.includes(option))}
            invalid={frame.error !== undefined}
            onChange={(isOn) =>
              onChange((now) =>
                field.options.filter((one) =>
                  one === option ? isOn : readTexts(now).includes(one),
                ),
              )
            }
          />
        ))}
        {(frame.error ?? frame.help) && (
          <p
            id={id}
            className={clsx("text-sm", frame.error ? "text-danger" : "text-muted-foreground")}
          >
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
