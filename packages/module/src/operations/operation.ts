import * as Schema from "effect/Schema";

import type { Logging } from "../activity/thing.ts";
import type { StaffNeeds } from "../calls/contract.ts";
import type { Many } from "../lists/selection.ts";

/**
 * Who may ask for an operation. Without any of these, only the business may: that is `site.system`, a
 * job and an event. A `visitor` asks for their own things, and the handler has to see to that. Staff
 * ask in Studio, and need this one thing. `public` is for whoever asks, also before anybody has
 * signed in. One for staff also says `business` if the package of the site asks for it, because a site
 * that was built with an earlier version goes on asking.
 */
export interface AtTheDoors {
  readonly visitor?: true;
  readonly public?: true;
  readonly staff?: StaffNeeds;
  readonly business?: true;
  readonly modules?: never;
}
/** Only other modules may ask, with `ask`. Not even the site's own code finds it. */
export interface OnlyModules {
  readonly modules: true;
  readonly visitor?: never;
  readonly public?: never;
  readonly staff?: never;
  readonly business?: never;
}
type Who = AtTheDoors | OnlyModules;

/** Whether the package of the site can ask for it, for a visitor or for the business. */
export const isForSite = ({ modules, visitor, business, staff, public: anybody }: Who) =>
  modules === undefined && (visitor ?? business ?? (staff ?? anybody) === undefined);

/** Whether a module that a site added can ask for it. What only staff may do stays with them. */
export const isForAdded = (who: Who) => who.modules === true || isForSite(who);

/** What the doors of the Runtime know about an operation. It is plain data. */
export interface AboutOperation {
  /** A sentence for whoever looks for it, such as a coding agent. */
  readonly says: string;
  readonly who: Who;
  /** It changes nothing. */
  readonly reads: boolean;
  /** It also works while somebody looks at a preview, as all do that only read. */
  readonly inPreview: boolean;
  /**
   * It has to wait for something other than the database: it asks a bank, sends something or asks the
   * site's own code. It opens its transactions itself. Any other one that changes something runs in one
   * transaction, so it must not wait.
   */
  readonly waits: boolean;
  /** What the activity log keeps of it, if staff ask. */
  readonly logging: Logging;
  /** Staff can also do it to many at once. */
  readonly many?: Many;
  /**
   * The input that names one decision, such as "once". The handler does its work in `recorded`, so the
   * same submission again gives the first answer and changes nothing. One with other content is refused,
   * and the refusal says that the earlier one was saved. Without this, nobody may send it again by
   * themselves after an answer that got lost.
   */
  readonly recorded?: string;
}

/** One thing that a module does, for the site's code, for Studio and for agents. */
export interface Operation<
  Input extends Schema.Struct.Fields,
  Output extends Schema.Top,
  Allowed extends Who,
  Reads extends boolean = boolean,
  Recorded extends string = string,
> extends AboutOperation {
  readonly recorded?: Recorded;
  readonly reads: Reads;
  readonly input: Schema.Struct<Input>;
  readonly output: Output;
  readonly who: Allowed;
}

interface Parts<Input extends Schema.Struct.Fields, Output extends Schema.Top> {
  readonly says: string;
  readonly input: Input;
  readonly output: Output;
  readonly reads?: boolean;
  /**
   * It changes something, and a page has to open in a preview all the same. The handler sees to it
   * that nothing changes there.
   */
  readonly inPreview?: boolean;
  readonly waits?: boolean;
  /** Without it, "change", and "never" for what only reads. */
  readonly log?: Logging["log"];
  /** Who knows what it changes: a name in `things` of `defineModule`. */
  readonly thing?: string;
  /** Without it, only to one at a time. */
  readonly many?: Many;
}
/** What only reads has nothing to record. */
type Recording<Input, Reads, Recorded> = {
  readonly recorded?: Reads extends true ? never : Recorded & keyof Input;
};

export function operation<
  const Input extends Schema.Struct.Fields,
  Output extends Schema.Top,
  const Allowed extends Who,
  Reads extends boolean = false,
  const Recorded extends string = never,
>(
  parts: Parts<Input, Output> &
    Recording<Input, Reads, Recorded> & { readonly who: Allowed; readonly reads?: Reads },
): Operation<Input, Output, Allowed, NoInfer<Reads>, NoInfer<Recorded>>;
/** Only the business may ask. */
export function operation<
  const Input extends Schema.Struct.Fields,
  Output extends Schema.Top,
  Reads extends boolean = false,
  const Recorded extends string = never,
>(
  parts: Parts<Input, Output> &
    Recording<Input, Reads, Recorded> & { readonly who?: never; readonly reads?: Reads },
): Operation<Input, Output, {}, NoInfer<Reads>, NoInfer<Recorded>>;
export function operation<Input extends Schema.Struct.Fields, Output extends Schema.Top>({
  says,
  input,
  output,
  who = {},
  reads = false,
  inPreview = reads,
  waits = false,
  log = reads ? "never" : "change",
  thing,
  many,
  recorded,
}: Parts<Input, Output> & {
  readonly who?: Who;
  readonly recorded?: string;
}): Operation<Input, Output, Who> {
  return {
    says,
    input: Schema.Struct(input),
    output,
    who,
    reads,
    inPreview,
    waits,
    logging: { log, ...(thing !== undefined && { thing }) },
    ...(many && { many }),
    ...(recorded !== undefined && { recorded }),
  };
}

/** An operation whose values need no services to be read or written. */
export interface AnyOperation extends AboutOperation {
  readonly input: Schema.Codec<object, unknown>;
  readonly output: Schema.Codec<unknown, unknown>;
}
export interface AnyOperations {
  readonly [name: string]: AnyOperation;
}

/** See `hook`. */
export interface Hook<Input extends Schema.Struct.Fields, Output extends Schema.Top> {
  readonly says: string;
  readonly input: Schema.Struct<Input>;
  readonly output: Output;
  readonly reads: boolean;
}
export interface AnyHook extends Pick<AnyOperation, "says" | "input" | "output" | "reads"> {}
export interface AnyHooks {
  readonly [name: string]: AnyHook;
}

/**
 * What a module does, by the name of each operation, and where others can join in. All names begin
 * with the module's.
 */
export interface Contract<
  Id extends string,
  Operations extends AnyOperations,
  Hooks extends AnyHooks = {},
> {
  readonly id: Id;
  readonly operations: Operations;
  readonly hooks?: Hooks;
}
export const contract = <
  const Id extends string,
  const Operations extends AnyOperations,
  const Hooks extends AnyHooks = {},
>(
  id: Id,
  parts: { readonly operations: Operations; readonly hooks?: Hooks },
): Contract<Id, Operations, Hooks> => ({ id, ...parts });

type Named<One> =
  One extends Contract<infer Id, infer Operations>
    ? {
        [Name in keyof Operations & string]: {
          readonly _tag: `${Id}.${Name}`;
          readonly payloadSchema: Operations[Name]["input"];
          readonly successSchema: Operations[Name]["output"];
          /** The input that names a decision, or `never` if the operation records none. */
          readonly recorded: NonNullable<Operations[Name]["recorded"]>;
        };
      }[keyof Operations & string]
    : never;
/** Those of these operations that somebody may ask for. */
type Allowing<One, Asks> =
  One extends Contract<infer Id, infer Operations>
    ? Named<
        Contract<
          Id,
          {
            [
              Name in keyof Operations as Operations[Name]["who"] extends Asks ? Name : never
            ]: Operations[Name];
          }
        >
      >
    : never;
/** The operations that a contract describes, without those that are only for other modules. */
export type OperationsOf<One> = Allowing<One, AtTheDoors>;
/** Those that Studio can ask for. */
export type StaffOperationsOf<One> = Allowing<One, { readonly staff: StaffNeeds }>;
type ForSite =
  | { readonly visitor: true }
  | { readonly business: true }
  | { readonly staff?: never; readonly public?: never; readonly modules?: never };

/** Those that the package of the site can ask for, as `isForSite` says. */
export type SiteOperationsOf<One> = Allowing<One, ForSite>;

/** Names accepted by `isForAdded` when an installed module asks. */
export type AddedOperationName<Operations extends AnyOperations> = {
  [Name in keyof Operations]: Operations[Name]["who"] extends ForSite | OnlyModules ? Name : never;
}[keyof Operations] &
  string;

/** What a handler of this operation gets. */
export type InputOf<
  One extends Contract<string, AnyOperations>,
  Name extends keyof One["operations"],
> = One["operations"][Name]["input"]["Type"];
