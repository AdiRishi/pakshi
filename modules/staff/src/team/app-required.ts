import type { InputOf } from "@repo/module/contract";
import { Database, transaction } from "@repo/module/runtime";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";

import type { team } from "../contract/index.ts";

/** Whether an owner has asked everybody on the team to use an authenticator app. */
export const isAppRequired = Effect.gen(function* () {
  const { sql } = yield* Database;
  const [found] = yield* sql`SELECT 1 FROM staff_app_required`;
  return found !== undefined;
});

/** Whoever asks for it has the app, because this takes a code from it. */
export const requireApp = Effect.fnUntraced(function* ({
  isRequired,
}: InputOf<typeof team, "require_app">) {
  const { sql } = yield* Database;
  yield* sql`DELETE FROM staff_app_required`;
  if (isRequired)
    yield* sql`INSERT INTO staff_app_required (since) VALUES (${yield* Clock.currentTimeMillis})`;
}, transaction);
