import { operation as anyOperation, type OnlyModules, type Operation } from "@repo/module/contract";
import type { Problem } from "@repo/module/site";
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
  /** @deprecated */
  readonly staff?: Problem<"Studio has no pages of a module yet, so staff can't ask. Leave `who` out, and let the site ask in a button of its own with site.studio.button.">;
}

/** The same without `staff`, which nobody can write anyway. */
type Asked<Allowed> = Allowed extends { readonly modules: true }
  ? OnlyModules
  : { readonly [Who in "visitor" | "business" as Who extends keyof Allowed ? Who : never]: true };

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
  parts: Parts<Input, Output> & { readonly who: Allowed },
): Operation<Input, Output, Asked<Allowed>>;
export function operation(parts: Parts<Schema.Struct.Fields, Schema.Top>) {
  return anyOperation(parts);
}
