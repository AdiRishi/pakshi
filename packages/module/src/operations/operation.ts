import * as Schema from "effect/Schema";

import type { Logging } from "../activity/thing.ts";
import type { StaffNeeds } from "../calls/contract.ts";
import type { Many } from "../lists/selection.ts";

/**
 * Who may ask for an operation. The business may ask for each of them, so it doesn't stand here: that
 * is `site.system`, a job and an event. A `visitor` asks for their own things, and the handler has to
 * see to that. Staff ask in Studio, and need this one thing. `public` is for whoever asks, also
 * before anybody has signed in.
 */
interface Who<Staff extends StaffNeeds = StaffNeeds> {
  readonly visitor?: true;
  readonly public?: true;
  readonly staff?: Staff;
}

/** What the doors of the Runtime know about an operation. It is plain data. */
export interface AboutOperation {
  /** A sentence for whoever looks for it, such as a coding agent. */
  readonly says: string;
  readonly who: Who;
  /** It changes nothing, so it also works while somebody looks at a preview. */
  readonly reads: boolean;
  /**
   * It has to wait for something other than the database: it asks a bank, sends something or makes a
   * hash. It opens its transactions itself. Any other one that changes something runs in one
   * transaction, so it must not wait.
   */
  readonly waits: boolean;
  /** What the activity log keeps of it, if staff ask. */
  readonly logging: Logging;
  /** Staff can also do it to many at once. */
  readonly many?: Many;
}

/** One thing that a module does, for the site's code, for Studio and for agents. */
export interface Operation<
  Input extends Schema.Struct.Fields,
  Output extends Schema.Top,
  Staff extends StaffNeeds,
> extends AboutOperation {
  readonly input: Schema.Struct<Input>;
  readonly output: Output;
  readonly who: Who<Staff>;
}

export const operation = <
  const Input extends Schema.Struct.Fields,
  Output extends Schema.Top,
  const Staff extends StaffNeeds = never,
>({
  says,
  input,
  output,
  who = {},
  reads = false,
  waits = false,
  log = reads ? "never" : "change",
  thing,
  many,
}: {
  readonly says: string;
  readonly input: Input;
  readonly output: Output;
  /** Without it, only the business. */
  readonly who?: Who<Staff>;
  readonly reads?: boolean;
  readonly waits?: boolean;
  /** Without it, "change", and "never" for what only reads. */
  readonly log?: Logging["log"];
  /** Who knows what it changes: a name in `things` of `defineModule`. */
  readonly thing?: string;
  /** Without it, only to one at a time. */
  readonly many?: Many;
}): Operation<Input, Output, Staff> => ({
  says,
  input: Schema.Struct(input),
  output,
  who,
  reads,
  waits,
  logging: { log, ...(thing !== undefined && { thing }) },
  ...(many && { many }),
});

/** An operation whose values need no services to be read or written. */
export interface AnyOperation extends AboutOperation {
  readonly input: Schema.Codec<object, unknown>;
  readonly output: Schema.Codec<unknown, unknown>;
}
export interface AnyOperations {
  readonly [name: string]: AnyOperation;
}

/** What a module does, by the name of each operation. The names begin with the module's. */
export interface Contract<Id extends string, Operations extends AnyOperations> {
  readonly id: Id;
  readonly operations: Operations;
}
export const contract = <const Id extends string, const Operations extends AnyOperations>(
  id: Id,
  { operations }: { readonly operations: Operations },
): Contract<Id, Operations> => ({ id, operations });

type Named<One> =
  One extends Contract<infer Id, infer Operations>
    ? {
        [Name in keyof Operations & string]: {
          readonly _tag: `${Id}.${Name}`;
          readonly payloadSchema: Operations[Name]["input"];
          readonly successSchema: Operations[Name]["output"];
        };
      }[keyof Operations & string]
    : never;
/** The operations that a contract describes, for whoever asks them. */
export type OperationsOf<One> = Named<One>;

type ForStaff<Operations extends AnyOperations> = {
  [Name in keyof Operations]: Extract<Operations[Name]["who"]["staff"], object> extends never
    ? never
    : Name;
}[keyof Operations];
/** Those that Studio can ask for. */
export type StaffOperationsOf<One> =
  One extends Contract<infer Id, infer Operations>
    ? Named<Contract<Id, Pick<Operations, ForStaff<Operations>>>>
    : never;

/** What a handler of this operation gets. */
export type InputOf<
  One extends Contract<string, AnyOperations>,
  Name extends keyof One["operations"],
> = One["operations"][Name]["input"]["Type"];
