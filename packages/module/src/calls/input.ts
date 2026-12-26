import { describeIssue, strictly } from "@repo/definition/schema";
import type { Json } from "@repo/definition/wire";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

import { Refusal } from "../refusal.ts";

/** Checks what somebody sent and refuses properties that the schema doesn't have. */
export const decodeInput = <Input>(schema: Schema.Codec<Input, unknown>) => {
  const decode = Schema.decodeUnknownEffect(schema, strictly);
  return (value: Json | File) =>
    decode(value).pipe(
      Effect.mapError(
        ({ issue }) => new Refusal({ code: "invalid", message: describeIssue(issue) }),
      ),
    );
};
