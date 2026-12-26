import { StaffRefusal } from "@repo/staff-client";
import { useQueryClient } from "@tanstack/react-query";

import { api } from "../api.ts";
import { useWords } from "../i18n/words.ts";
import type { Collection } from "../shell/site.ts";
import { refreshRecords, type SavedRecord } from "./data.ts";
import { RepeatDialog } from "./repeat-dialog.tsx";
import { datesIn, wasSavedBefore } from "./repeat.ts";
import { editable } from "./use-record-form.ts";
import { words } from "./words.ts";

interface RepeatRecordProps {
  collection: Collection;
  record: SavedRecord;
  onClose: () => void;
}

export function RepeatRecord({ collection, record, onClose }: RepeatRecordProps) {
  const { untitled } = useWords(words);
  const client = useQueryClient();
  const fields = editable(collection.fields);
  const [first] = datesIn(fields, record.values);
  if (first === undefined) return null;
  const own = Object.fromEntries(Object.entries(record.values).filter(([name]) => name in fields));
  return (
    <RepeatDialog
      title={record.title || untitled}
      first={first}
      fields={fields}
      values={own}
      onClose={() => {
        onClose();
        refreshRecords(client).catch(reportError);
      }}
      add={async (move, id) => {
        try {
          await api.call("records.create", {
            collection: collection.name,
            id,
            values: { ...move(own), ...(record.account && { accountId: record.account.id }) },
          });
        } catch (error) {
          if (!(error instanceof StaffRefusal && wasSavedBefore(error))) throw error;
        }
      }}
    />
  );
}
