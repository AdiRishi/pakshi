import {
  operation as anyOperation,
  type StaffNeeds,
  type OnlyModules,
  type Operation,
} from "@repo/module/contract";
import type * as Schema from "effect/Schema";

/** What a module says about itself, for the site and for other modules. */
export {
  type AnyOperations,
  type Contract,
  contract,
  type InputOf,
  job,
  type Operation,
  siteListing,
  sitePageOf,
} from "@repo/module/contract";
export { WireDate, WireMoney } from "@repo/definition/schema";

/**
 * Who may ask. Without any of these, only the code of the site may, for the business. A `visitor` asks
 * for their own things, and the handler has to see to that. With `modules`, only other modules may.
 */
interface WhoMayAsk {
  readonly visitor?: true;
  readonly business?: true;
  readonly modules?: true;
  /** A Studio page of this module can ask for a read with this permission. */
  readonly staff?: StaffNeeds;
}

type Asked<Allowed> = Allowed extends { readonly modules: true }
  ? OnlyModules
  : Pick<Allowed, keyof Allowed & ("visitor" | "business" | "staff")>;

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
  parts: Parts<Input, Output> & { readonly who: Allowed } & (Allowed extends {
      readonly staff: StaffNeeds;
    }
      ? { readonly reads: true }
      : {}),
): Operation<Input, Output, Asked<Allowed>>;
export function operation(parts: Parts<Schema.Struct.Fields, Schema.Top>) {
  return anyOperation(parts);
}
