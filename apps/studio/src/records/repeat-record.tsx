import { StaffRefusal } from "@repo/staff-client";
import { useQueryClient } from "@tanstack/react-query";

import { api } from "../api.ts";
import { useWords } from "../i18n/words.ts";
import { useClock, type Collection } from "../shell/site.ts";
import { refreshRecords, type SavedRecord } from "./data.ts";
import { RepeatDialog } from "./repeat-dialog.tsx";
import { daysBetween, dayOfEntry, movedBy } from "./repeat.ts";
import { editable } from "./use-record-form.ts";
import { words } from "./words.ts";

interface RepeatRecordProps {
  collection: Collection;
  record: SavedRecord;
  onClose: () => void;
}

export function RepeatRecord({ collection, record, onClose }: RepeatRecordProps) {
  const { untitled } = useWords(words);
  const clock = useClock();
  const client = useQueryClient();
  const fields = editable(collection.fields);
  const day = dayOfEntry(fields, record.values, clock);
  if (day === undefined) return null;
  const own = Object.fromEntries(Object.entries(record.values).filter(([name]) => name in fields));
  return (
    <RepeatDialog
      title={record.title || untitled}
      day={day}
      onClose={() => {
        onClose();
        refreshRecords(client).catch(reportError);
      }}
      add={async (next, id) => {
        const values = movedBy(daysBetween(day, next), fields, own, clock);
        try {
          await api.call("records.create", {
            collection: collection.name,
            id,
            values: { ...values, ...(record.account && { accountId: record.account.id }) },
          });
        } catch (error) {
          // It is there already, from a try whose answer never came.
          if (!(error instanceof StaffRefusal) || error.code !== "duplicate") throw error;
        }
      }}
    />
  );
}
