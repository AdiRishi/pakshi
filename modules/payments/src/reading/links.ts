import { visibleRecords } from "@repo/accounts";
import type { RecordName } from "@repo/data/contract";
import * as Effect from "effect/Effect";

import type { Payment } from "../books/rows.ts";

export const paymentLinks = Effect.fnUntraced(function* (
  rows: readonly { readonly record: RecordName | null; readonly opens: Payment["opens"] }[],
  others: readonly RecordName[] = [],
) {
  const links = rows.flatMap(({ record, opens }) => [
    ...(record ? [record] : []),
    ...Object.entries(opens ?? {}).flatMap(([collection, ids]) =>
      ids.map((id) => ({ collection, id })),
    ),
  ]);
  const visible = yield* visibleRecords([...links, ...others]);
  return {
    visible,
    record: (one: RecordName | null) => (one && visible(one) ? one : null),
    opens: (all: Payment["opens"]) => {
      if (!all) return null;
      const shown = Object.entries(all).flatMap(([collection, ids]) => {
        const named = ids.filter((id) => visible({ collection, id }));
        return named.length ? [[collection, named] as const] : [];
      });
      return shown.length ? Object.fromEntries(shown) : null;
    },
  };
});
