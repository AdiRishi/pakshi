import { labelOf, type FieldDefinition, type Fields, isLeftEmpty } from "@repo/definition";
import { dayText, decimalsOf, moneyText } from "@repo/definition/values";
import { wireDate, wireMoney, type Json } from "@repo/definition/wire";
import {
  AddressField,
  Button,
  CheckField,
  ChecksField,
  DateField,
  FieldRow,
  FieldsInside,
  LongTextField,
  MomentField,
  MoneyField,
  NumberField,
  SelectField,
  TextField,
  TimeField,
  useUi,
} from "@repo/ui";
import { lazy, Suspense, useState, type ReactNode } from "react";

import { fromLocalInput, isElsewhere, timeZoneName, toLocalInput } from "../format/clock.ts";
import { useNow } from "../format/now.ts";
import { useWords } from "../i18n/words.ts";
import { loadPart } from "../shell/part.ts";
import { useClock, useCollection, useSite } from "../shell/site.ts";
import { applyChange, type Change } from "./change.ts";
import { useEditing, useProblem } from "./editing.ts";
import { FileField, ImageField } from "./files.tsx";
import { Group } from "./group.tsx";
import { ItemsField } from "./items.tsx";
import { LinkField } from "./link.tsx";
import { ReferenceField } from "./reference.tsx";
import { Show } from "./show.tsx";
import { TranscriptField } from "./transcript.tsx";
import {
  isBlank,
  isNeeded,
  readAddress,
  readBoolean,
  readMoment,
  readMoney,
  readNumber,
  readObject,
  readPrice,
  readText,
  readTexts,
  type Values,
} from "./values.ts";
import { words } from "./words.ts";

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
  <div className="grid grid-cols-[minmax(0,1fr)] gap-5">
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
const Fixed = ({ label, why, children }: FixedProps) => (
  <div className="grid gap-1.5">
    <p className="font-medium">{label}</p>
    <div className="bg-wash rounded-lg px-3 py-2">{children}</div>
    <p className="text-muted-foreground text-sm text-pretty">{why}</p>
  </div>
);

function Edit(props: EditPropsBeside) {
  const { below } = useEditing();
  return (
    <div data-field={props.path} className="grid min-w-0 grid-cols-[minmax(0,1fr)] gap-1.5">
      <Input {...props} />
      {below?.(props)}
    </div>
  );
}

function Input({ beside, ...props }: EditPropsBeside) {
  const text = useWords(words);
  const { titles } = useEditing();
  const { name, field, value } = props;
  if (field.kind === "privateLink" || ("staff" in field && field.staff === "read"))
    return (
      <Fixed
        label={labelOf(name, field)}
        why={"changeNeeds" in field && field.changeNeeds ? text.notYourRole : text.fixed}
      >
        <Show field={field} value={value} titles={titles} />
      </Fixed>
    );
  switch (field.kind) {
    case "text":
      return <TextEdit {...props} field={field} />;
    case "slug":
      return <SlugEdit {...props} field={field} beside={beside} />;
    case "number":
      return <NumberEdit {...props} field={field} />;
    case "amount":
      return <AmountEdit {...props} field={field} />;
    case "price":
      return <PriceEdit {...props} field={field} />;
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
    case "account":
      return <ReferenceField {...props} field={{ ...field, kind: "reference", to: "accounts" }} />;
    case "image":
      return <ImageField {...props} field={field} />;
    case "file":
      return <FileField {...props} field={field} />;
    case "link":
      return <LinkField {...props} field={field} />;
    case "transcript":
      return <TranscriptField {...props} field={field} beside={beside} />;
    case "group":
      return <GroupEdit {...props} field={field} />;
    case "address":
      return <AddressEdit {...props} field={field} />;
    // Only the site's code writes it, so it never gets here.
    case "json":
      return null;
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

/** The fields of a group, one below the other. */
function GroupEdit({ value, onChange, ...props }: EditProps<"group">) {
  const { fields, optional = false } = props.field;
  return (
    <FieldsInside {...useOwn(props)}>
      <FieldList
        fields={fields}
        values={readObject(value) ?? {}}
        prefix={`${props.path}.`}
        onChange={(name, change) =>
          onChange((now) => {
            const before = readObject(now) ?? {};
            const values = { ...before, [name]: applyChange(change, before[name]) };
            return optional && isLeftEmpty(props.field, values) ? null : values;
          })
        }
      />
    </FieldsInside>
  );
}

const noAddress = {
  name: "",
  line1: "",
  line2: "",
  city: "",
  region: "",
  postcode: "",
  country: "",
  phone: "",
};

/** An address with the parts of its country, and who is there. */
function AddressEdit({ value, onChange, ...props }: EditProps<"address">) {
  const text = useWords(words);
  const { problems } = useEditing();
  // The country comes first, and alone it isn't an address yet.
  const [country, setCountry] = useState("");
  const address = readAddress(value) ?? { ...noAddress, country };
  const change = (next: typeof noAddress) => {
    setCountry(next.country);
    const isEmpty = props.field.optional && isLeftEmpty(props.field, next);
    onChange(!isEmpty && Object.values(next).some(Boolean) ? next : null);
  };
  return (
    <div className="grid gap-4">
      <AddressField
        {...useOwn(props)}
        value={address}
        onChange={change}
        mistakeAt={(part) => problems.get(`${props.path}.${part}`)?.message}
      />
      <FieldRow>
        <TextField
          label={text.addressName}
          value={address.name}
          onChange={(name) => change({ ...address, name })}
        />
        <TextField
          type="tel"
          label={text.addressPhone}
          value={address.phone}
          onChange={(phone) => change({ ...address, phone })}
        />
      </FieldRow>
    </div>
  );
}

/** What every field here takes: its name, its help, what is wrong with it, and who else changed it. */
export function useOwn({ name, field, path }: Pick<EditProps, "name" | "field" | "path">) {
  const { takeTheirs, canWait = false } = useEditing();
  return {
    label: labelOf(name, field),
    ...("help" in field && field.help !== undefined && { hint: field.help }),
    error: useProblem(path),
    isRequired: isNeeded(field) && !canWait,
    onTakeTheirs: takeTheirs?.(path),
  };
}

/** The same for the parts that aren't made of those of `@repo/ui` yet. */
export function useFrame(props: Pick<EditProps, "name" | "field" | "path">) {
  const { label, hint, error, isRequired } = useOwn(props);
  return { label: isRequired ? `${label} *` : label, help: hint, error };
}

function TextEdit({ value, onChange, ...props }: EditProps<"text">) {
  const { language } = useEditing();
  const { multiline = false, format, maxLength } = props.field;
  const text = {
    ...useOwn(props),
    value: readText(value) ?? "",
    onChange: (next: string) => onChange(next === "" ? null : next),
    ...(maxLength !== undefined && { maxLength }),
    ...(!format && { lang: language }),
  };
  return multiline ? (
    <LongTextField {...text} />
  ) : (
    <TextField {...text} type={format === "phone" ? "tel" : (format ?? "text")} />
  );
}

function SlugEdit({ value, onChange, beside, ...props }: EditPropsBeside<"slug">) {
  const text = useWords(words);
  const { collection, language } = useEditing();
  const { address } = useSite();
  const path = useCollection(collection)?.path;
  const own = useOwn(props);
  const slug = readText(value) ?? "";
  const { host } = new URL(address);
  const { under } = props.field;
  const above = under !== undefined && !isBlank(beside[under]) ? "…/" : "";
  const page = path?.replace("$language", language).replace(/\$[^/]+/u, above + (slug || "…"));
  return (
    <TextField
      {...own}
      label={props.field.label ?? text.address}
      {...(page !== undefined && {
        hint: [text.addressHint(host + page), under !== undefined && text.addressesBelow]
          .filter(Boolean)
          .join(" "),
      })}
      isRequired={false}
      type="url"
      placeholder={text.addressFollows}
      value={slug}
      onChange={(next) => onChange(next === "" ? null : next.replaceAll(/\s+/gu, "-"))}
    />
  );
}

function NumberEdit({ value, onChange, ...props }: EditProps<"number">) {
  const { decimals = 0, min, max } = props.field;
  return (
    <NumberField
      {...useOwn(props)}
      value={readNumber(value) ?? null}
      onChange={onChange}
      decimals={decimals}
      {...(min !== undefined && { min })}
      {...(max !== undefined && { max })}
    />
  );
}

function MoneyEdit({ value, onChange, ...props }: EditProps<"money">) {
  const { currency } = props.field;
  return (
    <MoneyField
      {...useOwn(props)}
      currency={currency}
      value={readMoney(value)?.[0] ?? null}
      onChange={(amount) => onChange(amount === null ? null : wireMoney(amount, currency))}
    />
  );
}

/** An amount in one of the currencies of its field. Staff choose which. */
function AmountEdit({ value, onChange, ...props }: EditProps<"amount">) {
  const { currency: label } = useWords(words);
  const { currencies } = props.field;
  const [units = null, saved] = readMoney(value) ?? [];
  const [picked, setPicked] = useState(currencies[0] ?? "");
  const currency = saved ?? picked;
  return (
    <div className="flex flex-wrap items-end gap-3">
      <div className="w-44">
        <MoneyField
          {...useOwn(props)}
          currency={currency}
          value={units}
          onChange={(amount) => onChange(amount === null ? null : wireMoney(amount, currency))}
        />
      </div>
      <SelectField
        label={label}
        choices={currencies.map((one) => ({ value: one, label: one }))}
        value={currency}
        onChange={(next) => {
          if (next === null) return;
          setPicked(next);
          // 25.00 pounds become 25 yen and not 2,500, which has as many of the smallest units.
          const factor = 10 ** (decimalsOf(next) - decimalsOf(currency));
          if (units !== null) onChange(wireMoney(Math.round(units * factor), next));
        }}
      />
    </div>
  );
}

/** One amount for each currency of a price, under the name of the currency. */
function PriceEdit({ value, onChange, ...props }: EditProps<"price">) {
  const { language } = useUi();
  const names = new Intl.DisplayNames(language, { type: "currency" });
  const { dropped: stillKept } = useWords(words);
  const { amounts, dropped } = readPrice(props.field.currencies, value);
  return (
    <Group {...useFrame(props)}>
      <div className="flex flex-wrap gap-4">
        {props.field.currencies.map((currency) => (
          <div key={currency} className="w-44">
            <MoneyField
              label={names.of(currency) ?? currency}
              currency={currency}
              value={amounts[currency]?.$money[0] ?? null}
              onChange={(amount) => {
                const { [currency]: _, ...others } = amounts;
                const all =
                  amount === null ? others : { ...others, [currency]: wireMoney(amount, currency) };
                onChange(Object.keys(all).length > 0 ? all : null);
              }}
            />
          </div>
        ))}
      </div>
      {dropped.length > 0 && (
        <p className="text-muted-foreground pt-1.5 text-sm text-pretty">
          {stillKept(dropped.map((money) => moneyText(...money, language)).join(", "))}
        </p>
      )}
    </Group>
  );
}

const BooleanEdit = ({ value, onChange, ...props }: EditProps<"boolean">) => (
  <CheckField
    {...useOwn(props)}
    value={readBoolean(value) ?? props.field.default ?? false}
    onChange={onChange}
  />
);

function DateEdit({ value, onChange, ...props }: EditProps<"date">) {
  const { fromRecord } = useWords(words);
  const { days = [] } = useEditing();
  const { language } = useUi();
  const chosen = readText(value) ?? null;
  return (
    <div className="grid gap-2">
      <DateField {...useOwn(props)} value={chosen} onChange={onChange} />
      {days.length > 0 && (
        <fieldset aria-label={fromRecord} className="flex flex-wrap gap-2">
          {days.map((day) => (
            <Button
              key={day}
              label={dayText(day, language)}
              variant={day === chosen ? "solid" : "outline"}
              onAction={() => onChange(day)}
            />
          ))}
        </fieldset>
      )}
    </div>
  );
}

const TimeEdit = ({ value, onChange, ...props }: EditProps<"time">) => (
  <TimeField {...useOwn(props)} value={readText(value) ?? null} onChange={onChange} />
);

/** Says whose clock a time is on, for somebody who is in another place than the site. */
function useZoneNote(time: number | undefined) {
  const { zone } = useWords(words);
  const clock = useClock();
  const now = useNow();
  return isElsewhere(time ?? now, clock) ? zone(timeZoneName(clock)) : undefined;
}

function MomentEdit({ value, onChange, ...props }: EditProps<"datetime">) {
  const clock = useClock();
  const own = useOwn(props);
  const time = readMoment(value);
  const note = useZoneNote(time);
  return (
    <MomentField
      {...own}
      hint={[own.hint, note].filter(Boolean).join(" ") || undefined}
      value={time === undefined ? null : toLocalInput(time, clock)}
      onChange={(local) => {
        const next = local === null ? undefined : fromLocalInput(local, clock);
        onChange(next === undefined ? null : wireDate(new Date(next)));
      }}
    />
  );
}

function SelectEdit({ value, onChange, ...props }: EditProps<"select">) {
  const { isEmpty } = useWords(words);
  const { options, many, optional } = props.field;
  const own = useOwn(props);
  const known = options.map((option) => ({ value: option, label: option }));
  if (many) {
    return <ChecksField {...own} choices={known} value={readTexts(value)} onChange={onChange} />;
  }
  const chosen = readText(value) ?? null;
  const isGone = chosen !== null && !options.includes(chosen);
  return (
    <SelectField
      {...own}
      choices={isGone ? [{ value: chosen, label: chosen }, ...known] : known}
      value={chosen}
      onChange={onChange}
      {...(optional && { none: isEmpty })}
    />
  );
}
