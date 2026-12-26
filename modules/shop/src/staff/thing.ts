import { type Json, wireDate } from "@repo/definition/wire";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";

const readId = Schema.decodeUnknownOption(Schema.Struct({ id: Schema.String }));
/** The `id` that a call brought. */
export const idIn = (input: Json) => Option.getOrElse(readId(input), () => ({ id: "" })).id;
export const timeOf = (at: number | null) => (at === null ? null : wireDate(new Date(at)));
