import type { UsageReport } from "@repo/definition/schema";
import { protectedOperations } from "@repo/definition/wire";
import type { InputOf } from "@repo/module/contract";
import { Call, type Database, type Refusal, staffRefusal } from "@repo/module/runtime";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";

import type { team } from "../contract/index.ts";
import { forStaff } from "../texts/staff/index.ts";
import { signedInOwner } from "./team.ts";

export type ReadUsage = (days: number) => Effect.Effect<typeof UsageReport.Type, Refusal, Database>;

export const UsageReader = Context.Reference<ReadUsage | null>("@repo/staff/UsageReader", {
  defaultValue: () => null,
});

export const usage = Effect.fnUntraced(function* ({ days }: InputOf<typeof team, "usage">) {
  const read = yield* UsageReader;
  if (!read) return yield* staffRefusal("not_allowed", forStaff.said("partGone"));
  yield* signedInOwner;
  const operations = protectedOperations((yield* Call).release.definition);
  return { ...(yield* read(days)), ...(operations.length && { turnstile: operations }) };
});
