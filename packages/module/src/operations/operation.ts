import * as Schema from "effect/Schema";

import type { StaffNeeds } from "../calls/contract.ts";

/**
 * Who may ask for an operation. The business may ask for each of them, so nobody names it: that is
 * `site.system`, a job and an event. A `visitor` asks for their own things, and the handler has to
 * see to that. Staff ask in Studio, and need what stands here.
 */
export type Asker = "visitor" | StaffNeeds;

/** One thing that a module does, for the site's code, for Studio and for agents. */
export interface Operation<
  Input extends Schema.Struct.Fields,
  Output extends Schema.Top,
  Who extends Asker,
> {
  /** A sentence for whoever looks for it, such as a coding agent. */
  readonly says: string;
  readonly input: Schema.Struct<Input>;
  readonly output: Output;
  readonly who: readonly Who[];
  /** It changes nothing, so it also works while somebody looks at a preview. */
  readonly reads: boolean;
}

export const operation = <
  const Input extends Schema.Struct.Fields,
  Output extends Schema.Top,
  const Who extends Asker = never,
>({
  says,
  input,
  output,
  who = [],
  reads = false,
}: {
  readonly says: string;
  readonly input: Input;
  readonly output: Output;
  /** Without it, only the business. */
  readonly who?: readonly Who[];
  readonly reads?: boolean;
}): Operation<Input, Output, Who> => ({
  says,
  input: Schema.Struct(input),
  output,
  who,
  reads,
});

/** An operation whose values need no services to be read or written. */
export interface AnyOperation {
  readonly says: string;
  readonly input: Schema.Codec<object, unknown>;
  readonly output: Schema.Codec<unknown, unknown>;
  readonly who: readonly Asker[];
  readonly reads: boolean;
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
  operations: Operations,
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
  [Name in keyof Operations]: Extract<Operations[Name]["who"][number], object> extends never
    ? never
    : Name;
}[keyof Operations];
/** Those that Studio can ask for. */
export type StaffOperationsOf<One> =
  One extends Contract<infer Id, infer Operations>
    ? Named<Contract<Id, Pick<Operations, ForStaff<Operations>>>>
    : never;

export const staffNeedsIn = ({ who }: Pick<AnyOperation, "who">) =>
  who.find((one) => one !== "visitor");
