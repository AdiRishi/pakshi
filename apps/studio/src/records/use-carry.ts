import type { Json } from "@repo/definition/wire";
import { toast, useUi } from "@repo/ui";
import { useQueryClient } from "@tanstack/react-query";
import { useState } from "react";

import { api } from "../api.ts";
import type { Values } from "../fields/values.ts";
import { useWords } from "../i18n/words.ts";
import type { Row } from "./columns.tsx";
import { refreshRecords } from "./data.ts";
import { words } from "./words.ts";

/** Changes a record that somebody has carried to another place, and offers to take it back. */
export function useCarry(collection: string) {
  const text = useWords(words);
  const { explain } = useUi();
  const client = useQueryClient();
  /** Another one after each refusal, so that the record stands in its old place again. */
  const [refusals, setRefusals] = useState(0);
  const change = async ({ id }: Pick<Row, "id">, version: string, values: Values) =>
    api.call("records.change", { collection, id, version, values });

  const carry = async (row: Row, values: { readonly [field: string]: Json }, done: string) => {
    try {
      const { version } = await change(row, row.version, values);
      const before = Object.fromEntries(
        Object.keys(values).map((field) => [field, row.values[field] ?? null]),
      );
      toast.success(done, {
        action: {
          label: text.undo,
          onAction: () => {
            change(row, version, before)
              .then(() => refreshRecords(client))
              .catch((error: Error) => toast.error(explain(error)));
          },
        },
      });
    } catch (error) {
      setRefusals((now) => now + 1);
      throw error;
    } finally {
      await refreshRecords(client);
    }
  };
  return { carry, refusals };
}
