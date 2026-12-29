import type { ModulePermission } from "@repo/definition";
import {
  contract as runtimeContract,
  operation as anyOperation,
  type AnyOperations,
  type AtTheDoors,
  type Contract as RuntimeContract,
  type OnlyModules,
  type Operation,
  type StaffNeeds,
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
  Operations
>;

type OwnStaffNeeds<Id extends string> = {
  readonly can: Exclude<StaffNeeds["can"], ModulePermission> | `${Id}.${string}`;
};

export const contract: <
  const Id extends string,
  const Operations extends AnyOperations &
    Record<
      string,
      {
        readonly who: WhoMayAsk & { readonly staff?: OwnStaffNeeds<NoInfer<Id>> };
      }
    >,
>(
  id: Id,
  parts: { readonly operations: Operations; readonly hooks?: never },
) => Contract<Id, Operations> = runtimeContract;

/**
 * Who may ask. Without any of these, only the code of the site may, for the business. A `visitor` asks
 * for their own things, and the handler has to see to that. With `modules`, only other modules may.
 */
type WhoMayAsk = OnlyModules | (AtTheDoors & { readonly public?: never });

type StaffAction = {
  readonly staff: { readonly can: ModulePermission };
  readonly visitor?: never;
  readonly business?: never;
};

interface Parts<
  Input extends Schema.Struct.Fields,
  Output extends Schema.Top,
  Reads extends boolean,
> {
  /** A sentence for whoever looks for it. */
  readonly says: string;
  readonly input: Input;
  readonly output: Output;
  /** It changes nothing. */
  readonly reads?: Reads;
  /** It waits for something other than the database, so there is no transaction around it. */
  readonly waits?: boolean;
}

/**
 * A staff action needs a permission declared by this module and accepts only staff callers.
 * Set reads to true for queries, which can also use Pakshi's built-in permissions.
 */
export function operation<
  const Input extends Schema.Struct.Fields,
  Output extends Schema.Top,
  Reads extends boolean = false,
>(
  parts: Parts<Input, Output, Reads> & { readonly who?: never },
): Operation<Input, Output, {}, NoInfer<Reads>>;
export function operation<
  const Input extends Schema.Struct.Fields,
  Output extends Schema.Top,
  const Allowed extends WhoMayAsk,
  Reads extends boolean = false,
>(
  parts: Parts<Input, Output, Reads> & { readonly who: Allowed } & (
      | { readonly reads: true }
      | { readonly who: { readonly staff?: never } | StaffAction }
    ),
): Operation<Input, Output, Allowed, NoInfer<Reads>>;
export function operation(parts: Parts<Schema.Struct.Fields, Schema.Top, boolean>) {
  return anyOperation(parts);
}
