import { daysBetween } from "@repo/definition/time";
import { StaffRefusal } from "@repo/staff-client";
import { useQueryClient } from "@tanstack/react-query";

import { api } from "../api.ts";
import { useWords } from "../i18n/words.ts";
import { useClock, type Collection } from "../shell/site.ts";
import { refreshRecords, type SavedRecord } from "./data.ts";
import { RepeatDialog } from "./repeat-dialog.tsx";
import { datesIn, movedBy, wasSavedBefore } from "./repeat.ts";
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
  const clock = useClock();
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
      add={async (copies, dates) => {
        const failed: { day: string; error: Error }[] = [];
        for (const { id, day } of copies) {
          const values = movedBy(daysBetween(dates.day, day), dates, own, clock);
          try {
            await api.call("records.create", {
              collection: collection.name,
              id,
              values: { ...values, ...(record.account && { accountId: record.account.id }) },
            });
          } catch (error) {
            if (!(error instanceof Error)) throw error;
            // A full room on one day must not stop the others.
            if (!(error instanceof StaffRefusal && wasSavedBefore(error)))
              failed.push({ day, error });
          }
        }
        return failed;
      }}
    />
  );
}
