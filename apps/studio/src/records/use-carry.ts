import type { Json } from "@repo/definition/wire";
import { toast, useUi } from "@repo/ui";
import { useQueryClient } from "@tanstack/react-query";

import { api } from "../api.ts";
import { useWords } from "../i18n/words.ts";
import type { Collection } from "../shell/site.ts";
import type { Row } from "./columns.tsx";
import { refreshRecords } from "./data.ts";
import { useAttempt } from "./use-attempt.ts";
import { useChange } from "./use-change.ts";
import { words } from "./words.ts";

type Changes = Readonly<Record<string, Json>>;

/** Changes a record that somebody has carried to another place, and offers to take it back. */
export function useCarry(collection: Collection) {
  const { name, fields } = collection;
  const text = useWords(words);
  const { explain } = useUi();
  const client = useQueryClient();
  const attempt = useAttempt(collection);
  const changeOver = useChange(collection);

  /** Keeps what a colleague changed in the other fields meanwhile, as the page of a record does. */
  const change = (row: Row, changes: Changes) =>
    attempt(
      row,
      async () =>
        (await changeOver(row, changes)) ??
        // Both have moved it. The server says so once more, in its own words.
        api.call("records.change", {
          collection: name,
          id: row.id,
          version: row.version,
          values: changes,
        }),
    );

  /** A release can take an option away, and then nobody can choose it again. */
  const isStillThere = (field: string, value: Json) => {
    const its = fields[field];
    return its?.kind !== "select" || value === null || its.options.some((one) => one === value);
  };

  return async (row: Row, changes: Changes, done: string) => {
    // Nobody can carry it again before the list has the new version, so this says nothing until then.
    const carried = await change(row, changes).finally(() => refreshRecords(client));
    if (!carried) return;
    const moved = { ...carried.value, values: { ...row.values, ...changes } };
    const before = Object.fromEntries(
      Object.keys(changes).map((field) => [field, row.values[field] ?? null]),
    );
    const canUndo = Object.entries(before).every(([field, value]) => isStillThere(field, value));
    toast.success(done, {
      ...(canUndo && {
        action: {
          label: text.undo,
          onAction: () => {
            change(moved, before)
              .then(() => refreshRecords(client))
              .catch((error: Error) => toast.error(explain(error)));
          },
        },
      }),
    });
  };
}
