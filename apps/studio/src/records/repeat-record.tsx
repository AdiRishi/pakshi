import { StaffRefusal } from "@repo/staff-client";
import { useQueryClient } from "@tanstack/react-query";

import { api } from "../api.ts";
import { useWords } from "../i18n/words.ts";
import { useClock, type Collection } from "../shell/site.ts";
import { refreshRecords, type SavedRecord } from "./data.ts";
import { RepeatDialog } from "./repeat-dialog.tsx";
import { datesOf, daysBetween, movedBy, wasSavedBefore } from "./repeat.ts";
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
  const dates = datesOf(fields, record.values, clock);
  if (!dates) return null;
  const own = Object.fromEntries(Object.entries(record.values).filter(([name]) => name in fields));
  return (
    <RepeatDialog
      title={record.title || untitled}
      dates={dates}
      fields={fields}
      onClose={() => {
        onClose();
        refreshRecords(client).catch(reportError);
      }}
      add={async (next, id) => {
        const values = movedBy(daysBetween(dates.day, next), dates, own, clock);
        try {
          await api.call("records.create", {
            collection: collection.name,
            id,
            values: { ...values, ...(record.account && { accountId: record.account.id }) },
          });
        } catch (error) {
          if (!(error instanceof StaffRefusal && wasSavedBefore(error))) throw error;
        }
      }}
    />
  );
}
