import type { FieldDefinition, Fields } from "@repo/definition";
import { dayText } from "@repo/definition/values";
import { wireDate, wireMoney, type Json } from "@repo/definition/wire";
import {
  Button,
  CheckField,
  ChecksField,
  DateField,
  LongTextField,
  MomentField,
  MoneyField,
  NumberField,
  PickField,
  PickSeveralField,
  SelectField,
  TextField,
  TimeField,
  useUi,
  type Found,
} from "@repo/ui";
import { useState } from "react";

import { applyChange } from "../fields/change.ts";
import { nameOf, titleIn, type Titles } from "../fields/describe.ts";
import { FieldList } from "../fields/edit.tsx";
import { EditingProvider, type Editing } from "../fields/editing.ts";
import {
  readBoolean,
  readMoment,
  readMoney,
  readNumber,
  readText,
  readTexts,
} from "../fields/values.ts";
import { fromLocalInput, toLocalInput } from "../format/clock.ts";
import { useWords } from "../i18n/words.ts";
import { useChoices } from "../lists/filters.ts";
import { useClock, useSite } from "../shell/site.ts";
import type { RecordForm } from "./use-record-form.ts";
import { words } from "./words.ts";

interface RecordFieldsProps {
  /** The collection that has these fields. The input of a button has the one that it belongs to. */
  collection: string;
  fields: Fields;
  form: RecordForm;
  titles: Titles;
  /** Days that somebody may want to choose, because they are in the record that this is about. */
  days?: readonly string[];
}

/** Everything that somebody can fill in, as the site's definition has it. */
export const RecordFields = ({ fields, ...props }: RecordFieldsProps) =>
  Object.entries(fields).map(([name, field]) => (
    <RecordField key={name} name={name} field={field} {...props} />
  ));

interface RecordFieldProps extends Omit<RecordFieldsProps, "fields"> {
  name: string;
  field: FieldDefinition;
}

function RecordField({ name, field, days = [], ...props }: RecordFieldProps) {
  const { form, titles, collection } = props;
  const clock = useClock();
  const { language } = useUi();
  const { fromRecord, isEmpty } = useWords(words);
  const choices = useChoices(collection, "records");
  const { value, onChange, error, isRequired = false, onTakeTheirs } = form.field(name);
  const own = {
    label: nameOf(name, field),
    ...("help" in field && field.help !== undefined && { hint: field.help }),
    error,
    isRequired,
    onTakeTheirs,
  };
  const change = (next: Json) => onChange(next);
  const changeText = (next: string) => onChange(next === "" ? null : next);

  switch (field.kind) {
    case "text": {
      const text = { ...own, value: readText(value) ?? "", onChange: changeText };
      const most = field.maxLength !== undefined && { maxLength: field.maxLength };
      if (field.multiline) return <LongTextField {...text} {...most} />;
      const type = field.format === "phone" ? "tel" : (field.format ?? "text");
      return <TextField {...text} {...most} type={type} />;
    }
    case "number":
      return (
        <NumberField
          {...own}
          value={readNumber(value) ?? null}
          onChange={change}
          decimals={field.decimals ?? 0}
          {...(field.min !== undefined && { min: field.min })}
          {...(field.max !== undefined && { max: field.max })}
        />
      );
    case "money":
      return (
        <MoneyField
          {...own}
          currency={field.currency}
          value={readMoney(value)?.[0] ?? null}
          onChange={(amount) =>
            onChange(amount === null ? null : wireMoney(amount, field.currency))
          }
        />
      );
    case "boolean":
      return <CheckField {...own} value={readBoolean(value) ?? false} onChange={change} />;
    case "date":
      return (
        <div className="grid gap-2">
          <DateField {...own} value={readText(value) ?? null} onChange={change} />
          {days.length > 0 && (
            <fieldset aria-label={fromRecord} className="flex flex-wrap gap-2">
              {days.map((day) => (
                <Button
                  key={day}
                  label={dayText(day, language)}
                  variant={day === value ? "solid" : "outline"}
                  onAction={() => onChange(day)}
                />
              ))}
            </fieldset>
          )}
        </div>
      );
    case "time":
      return <TimeField {...own} value={readText(value) ?? null} onChange={change} />;
    case "datetime": {
      const time = readMoment(value);
      return (
        <MomentField
          {...own}
          value={time === undefined ? null : toLocalInput(time, clock)}
          onChange={(local) => {
            const next = local === null ? undefined : fromLocalInput(local, clock);
            onChange(next === undefined ? null : wireDate(new Date(next)));
          }}
        />
      );
    }
    case "select": {
      const known = field.options.map((option) => ({ value: option, label: option }));
      if (field.many) {
        return <ChecksField {...own} choices={known} value={readTexts(value)} onChange={change} />;
      }
      const chosen = readText(value) ?? null;
      const isGone = chosen !== null && !field.options.includes(chosen);
      return (
        <SelectField
          {...own}
          choices={isGone ? [{ value: chosen, label: chosen }, ...known] : known}
          value={chosen}
          onChange={change}
          {...(field.optional && { none: isEmpty })}
        />
      );
    }
    case "reference":
      return (
        <ReferenceField
          {...own}
          many={field.many ?? false}
          ids={field.many ? readTexts(value) : [readText(value) ?? ""].filter(Boolean)}
          titleOf={(id) => titleIn(titles, field.to, id)}
          search={choices(field.to)}
          onIds={(ids) => onChange(field.many ? ids : (ids[0] ?? null))}
        />
      );
    default:
      return <OldField name={name} field={field} {...props} />;
  }
}

interface ReferenceFieldProps extends Pick<
  Parameters<typeof PickField>[0],
  "label" | "hint" | "error" | "isRequired" | "onTakeTheirs" | "search"
> {
  many: boolean;
  ids: readonly string[];
  titleOf: (id: string) => string | undefined;
  onIds: (ids: string[]) => void;
}

/** Picks records by their names, and keeps their IDs. */
function ReferenceField({ many, ids, titleOf, onIds, ...field }: ReferenceFieldProps) {
  const { untitled } = useWords(words);
  const [picked, setPicked] = useState<readonly Found[]>([]);
  const chosen = ids.map(
    (id): Found =>
      picked.find(({ value }) => value === id) ?? { value: id, label: titleOf(id) || untitled },
  );
  const choose = (next: readonly Found[]) => {
    setPicked(next);
    onIds(next.map(({ value }) => value));
  };
  return many ? (
    <PickSeveralField {...field} value={chosen} onChange={choose} />
  ) : (
    <PickField
      {...field}
      value={chosen[0] ?? null}
      onChange={(next) => choose(next ? [next] : [])}
    />
  );
}

/** Lists, files, pictures and formatted texts, which have their own parts until content moves. */
function OldField({
  name,
  field,
  form,
  titles,
  collection,
}: Omit<RecordFieldProps, "days"> & { form: RecordForm }) {
  const { languages } = useSite();
  const editing: Editing = {
    collection,
    area: "records",
    language: languages[0],
    titles,
    problems: form.problems,
    tries: form.refusals,
    readOnly: false,
  };
  const isOptional = "optional" in field && field.optional;
  // The same star as at the other fields. These parts only say what is optional.
  const label = isOptional ? nameOf(name, field) : `${nameOf(name, field)} *`;
  return (
    <EditingProvider value={editing}>
      <FieldList
        fields={{ [name]: { ...field, label } }}
        values={form.values}
        onChange={(_, change) => form.change(name, applyChange(change, form.readNow(name)))}
      />
    </EditingProvider>
  );
}
