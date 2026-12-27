import {
  contract as runtimeContract,
  operation as anyOperation,
  type AnyOperations,
  type AtTheDoors,
  type Contract as RuntimeContract,
  type OnlyModules,
  type Operation,
} from "@repo/module/contract";
import type * as Schema from "effect/Schema";

/** What a module says about itself, for the site and for other modules. */
export {
  type AnyOperations,
  type InputOf,
  job,
  type Operation,
  siteListing,
  sitePageOf,
} from "@repo/module/contract";
export { WireDate, WireMoney } from "@repo/definition/schema";

export type Contract<Id extends string, Operations extends AnyOperations> = RuntimeContract<
  Id,
  Operations,
  never
>;

export const contract = <const Id extends string, const Operations extends AnyOperations>(
  id: Id,
  parts: Omit<Contract<Id, Operations>, "id">,
): Contract<Id, Operations> => runtimeContract<Id, Operations, never>(id, parts);

/**
 * Who may ask. Without any of these, only the code of the site may, for the business. A `visitor` asks
 * for their own things, and the handler has to see to that. With `modules`, only other modules may.
 */
type WhoMayAsk = OnlyModules | (AtTheDoors & { readonly public?: never });

interface Parts<Input extends Schema.Struct.Fields, Output extends Schema.Top> {
  /** A sentence for whoever looks for it. */
  readonly says: string;
  readonly input: Input;
  readonly output: Output;
  /** It changes nothing. */
  readonly reads?: boolean;
  /** It waits for something other than the database, so there is no transaction around it. */
  readonly waits?: boolean;
}

/** One thing that the module does, for the code of the site and for other modules. */
export function operation<const Input extends Schema.Struct.Fields, Output extends Schema.Top>(
  parts: Parts<Input, Output> & { readonly who?: never },
): Operation<Input, Output, {}>;
export function operation<
  const Input extends Schema.Struct.Fields,
  Output extends Schema.Top,
  const Allowed extends WhoMayAsk,
>(
  parts: Parts<Input, Output> & { readonly who: Allowed } & (
      | { readonly reads: true }
      | { readonly who: { readonly staff?: never } }
    ),
): Operation<Input, Output, Allowed>;
export function operation(parts: Parts<Schema.Struct.Fields, Schema.Top>) {
  return anyOperation(parts);
}
