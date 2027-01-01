import type { Database } from "@repo/module/runtime";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";

import { foldedFile } from "./folded.ts";
import type { Stored } from "./stored.ts";

type Upload = Pick<typeof Stored.Type, "id" | "name" | "type" | "bytes" | "width" | "height">;

export const saveFile = Effect.fnUntraced(function* (
  sql: Database["Service"]["sql"],
  file: Upload,
  sent: string | null,
) {
  const now = yield* Clock.currentTimeMillis;
  yield* sql`INSERT INTO files ${sql.insert({
    ...file,
    folded: foldedFile({ name: file.name, alt: {} }),
    public_id: crypto.randomUUID(),
    object: file.id,
    added_at: now,
    uploaded_at: now,
    unused_since: now,
    sent,
  })}`;
});
