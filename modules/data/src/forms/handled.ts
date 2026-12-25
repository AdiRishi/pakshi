import { Call, Database } from "@repo/module/runtime";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";

import type { Collection } from "../schema/layout.ts";
import { identifier } from "../schema/text.ts";

/** Says that staff have dealt with what a visitor sent. Whoever did it first stays the one. */
export const markAsHandled = Effect.fnUntraced(function* ({ table }: Collection, id: string) {
  const { sql } = yield* Database;
  const { staff } = yield* Call;
  yield* sql.unsafe(
    `UPDATE ${identifier(table)} SET handled_at = ?, handled_by = ?
      WHERE id = ? AND deleted_at IS NULL AND handled_at IS NULL`,
    [yield* Clock.currentTimeMillis, staff?.name ?? "", id],
  );
});

export const markAsNew = Effect.fnUntraced(function* ({ table }: Collection, id: string) {
  const { sql } = yield* Database;
  yield* sql.unsafe(
    `UPDATE ${identifier(table)} SET handled_at = NULL, handled_by = NULL
      WHERE id = ? AND deleted_at IS NULL`,
    [id],
  );
});
