import type { Module, Pages } from "../module.ts";
import { defineModule, type Handlers } from "../operations/define-module.ts";
import type { AnyOperations, Contract } from "../operations/operation.ts";
import type { Call, GivenServices } from "./services.ts";

export type InstallableModule<Services = never> = Pick<
  Module<Services | Call>,
  | "id"
  | "migrations"
  | "operations"
  | "work"
  | "answers"
  | "schedules"
  | "waits"
  | "attention"
  | "explainJob"
  | "backup"
> & { readonly pages?: Pages<Services, Call> };

type Supported = InstallableModule<GivenServices>;
type Parts = Omit<Supported, "id" | "operations" | "work"> & {
  readonly jobs?: NonNullable<Supported["work"]>;
  readonly handlers: object;
};

type Defined<Operations, Options extends Parts> = Omit<Options, "handlers" | "jobs"> & {
  readonly id: string;
  readonly operations: Operations;
  readonly work: Extract<Options["jobs"], readonly unknown[]> | readonly [];
};

/** Give each operation a handler that uses only services supplied to installed modules. */
export function defineAddedModule<
  const Operations extends AnyOperations,
  Done extends Handlers<Operations, GivenServices | Call>,
  const Options extends Parts,
>(
  contract: Contract<string, Operations, never>,
  parts: Options & {
    readonly handlers: Done & { [Name in Exclude<keyof Done, keyof Operations>]: never };
  } & { [Key in Exclude<keyof Options, keyof Parts>]: never },
): Defined<ReturnType<typeof defineModule<string, Operations, Done>>["operations"], Options>;
export function defineAddedModule(
  contract: Contract<string, AnyOperations>,
  parts: Parts & { readonly handlers: Handlers<AnyOperations, GivenServices | Call> },
) {
  return defineModule(contract, parts);
}
