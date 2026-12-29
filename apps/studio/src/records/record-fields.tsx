import type { Fields } from "@repo/definition";

import { applyChange } from "../fields/change.ts";
import type { Titles } from "../fields/describe.ts";
import { FieldList } from "../fields/edit.tsx";
import { EditingProvider, type Editing } from "../fields/editing.ts";
import { useSite } from "../shell/site.ts";
import type { RecordForm } from "./use-record-form.ts";

interface RecordFieldsProps {
  /** The collection that has these fields. The input of a button has the one that it belongs to. */
  collection: string;
  area?: Editing["area"];
  language?: string;
  fields: Fields;
  form: RecordForm;
  titles: Titles;
  /** Days that somebody may want to choose, because they are in the record that this is about. */
  days?: readonly string[];
}

/** Everything that somebody can fill in, as the site's definition has it. */
export function RecordFields({
  collection,
  area = "records",
  language,
  fields,
  form,
  titles,
  days = [],
}: RecordFieldsProps) {
  const { languages } = useSite();
  return (
    <EditingProvider
      value={{
        collection,
        area,
        language: language ?? languages[0],
        titles,
        problems: form.problems,
        tries: form.refusals,
        canWait: form.canWait,
        days,
        takeTheirs: (path) => (path in fields ? form.field(path).onTakeTheirs : undefined),
      }}
    >
      <FieldList
        fields={fields}
        values={form.values}
        onChange={(name, change) => form.change(name, applyChange(change, form.readNow(name)))}
      />
    </EditingProvider>
  );
}
