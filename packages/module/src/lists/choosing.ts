import type { Permission } from "@repo/definition";
import type { Json } from "@repo/definition/wire";
import * as Effect from "effect/Effect";
import * as Predicate from "effect/Predicate";
import type * as Schema from "effect/Schema";

import type { Call } from "../calls/call.ts";
import { type Failure, onlyRefusals } from "../calls/failure.ts";
import { decodeInput } from "../calls/input.ts";
import type { Refusal } from "../refusal.ts";
import type { PageAsked } from "./page.ts";

/** Everything that a list finds for one question, as SQL. The list reads its pages from the same. */
export interface Chosen extends Pick<PageAsked, "from" | "where" | "order" | "selectionRevision"> {
  /** The ID of each, as SQL. */
  readonly id: string;
  /** Rows eligible for bulk work when the selection is saved. The list still counts every visible row. */
  readonly eligible?: (operation: string, input: Schema.JsonObject) => PageAsked["where"];
  /** What changes whenever somebody changes it, as SQL. */
  readonly version?: string;
  /** When it came into this list, and when somebody last changed it, as SQL. */
  readonly addedAt: string;
  readonly changedAt?: string;
  /** The same two for what somebody reads there before they decide about it. */
  readonly reads?: { readonly version: string; readonly changedAt: string };
  /** What somebody has to be allowed to read to know the question, because it names some of it. */
  readonly names: readonly Permission[];
}

/** Refuses a question that the list can't answer, or not for whoever asks. */
export type Choose<Services> = (asked: Json) => Effect.Effect<Chosen, Refusal, Services | Call>;

/** Lets staff choose in a list, and keep a view of it. `input` is what the list takes. */
export const choosing = <Input, Services>(
  input: Schema.Codec<Input, unknown>,
  choose: (input: Input) => Effect.Effect<Chosen, Failure, Services | Call>,
): Choose<Services> => {
  const decode = decodeInput(input);
  // A selection leaves out what is only about one page.
  return (asked) =>
    decode(Predicate.isObject(asked) ? { ...asked, cursor: null } : asked).pipe(
      Effect.flatMap(choose),
      onlyRefusals,
    );
};
