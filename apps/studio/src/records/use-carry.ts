import type { Json } from "@repo/definition/wire";
import { toast, useUi } from "@repo/ui";
import { useQueryClient } from "@tanstack/react-query";

import { api } from "../api.ts";
import { useWords } from "../i18n/words.ts";
import { saveOver } from "../saving/merge.ts";
import type { Collection } from "../shell/site.ts";
import type { Row } from "./columns.tsx";
import { recordQuery, refreshRecords } from "./data.ts";
import { words } from "./words.ts";

type Changes = Readonly<Record<string, Json>>;

/** Changes a record that somebody has carried to another place, and offers to take it back. */
export function useCarry({ name, fields }: Collection) {
  const text = useWords(words);
  const { explain } = useUi();
  const client = useQueryClient();

  /** Keeps what a colleague changed in the other fields meanwhile, as the page of a record does. */
  async function change({ id, version, values }: Row, changes: Changes) {
    let changed: Pick<Row, "id" | "version"> | undefined;
    const send = async (seen: string) => {
      changed = await api.call("records.change", {
        collection: name,
        id,
        version: seen,
        values: changes,
      });
      return changed;
    };
    const isSaved = await saveOver({
      saved: values,
      changes,
      version,
      send,
      readAgain: async () =>
        (await client.query({ ...recordQuery(name, id), staleTime: 0 })).record,
    });
    // Both have moved it. The server says so once more, in its own words.
    return isSaved && changed ? changed : send(version);
  }

  /** A release can take an option away, and then nobody can choose it again. */
  const isStillThere = (field: string, value: Json) => {
    const its = fields[field];
    return its?.kind !== "select" || value === null || its.options.some((one) => one === value);
  };

  return async (row: Row, changes: Changes, done: string) => {
    // Nobody can carry it again before the list has the new version, so this says nothing until then.
    const { version } = await change(row, changes).finally(() => refreshRecords(client));
    const moved = { ...row, version, values: { ...row.values, ...changes } };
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
