import { describeIssue, strictly } from "@repo/definition/schema";
import type { Json } from "@repo/definition/wire";
import * as Effect from "effect/Effect";
import { flow } from "effect/Function";
import * as Schema from "effect/Schema";

import { Refusal } from "../refusal.ts";

export const invalidInput = ({ issue }: Schema.SchemaError) =>
  new Refusal({ code: "invalid", message: describeIssue(issue) });

const decodeStrictly = <Input>(schema: Schema.Codec<Input, unknown>) =>
  flow(Schema.decodeUnknownEffect(schema, strictly), Effect.mapError(invalidInput));

/** Checks what somebody sent and refuses properties that the schema doesn't have. */
export const decodeInput = <Input>(
  schema: Schema.Codec<Input, unknown>,
): ((value: Json | File) => Effect.Effect<Input, Refusal>) => decodeStrictly(schema);

export const checkValues = <Input extends object>(schema: Schema.Codec<Input, unknown>) =>
  decodeStrictly(Schema.toType(schema));
