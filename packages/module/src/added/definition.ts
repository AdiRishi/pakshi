import type * as Effect from "effect/Effect";

import type { Module, Pages } from "../module.ts";
import { defineModule, type Handlers } from "../operations/define-module.ts";
import type { Work } from "../operations/job.ts";
import type { AnyOperations, Contract } from "../operations/operation.ts";
import type { Call, GivenServices } from "./services.ts";

export interface InstallableModule<Services extends GivenServices | Call = never> extends Pick<
  Module<Services | Call>,
  | "id"
  | "migrations"
  | "operations"
  | "answers"
  | "schedules"
  | "waits"
  | "attention"
  | "explainJob"
  | "backup"
> {
  readonly work?: readonly Work<Services | Call>[];
  readonly pages?: Pages<Services, Call>;
}

type Supported = InstallableModule<GivenServices>;
type Parts = Omit<Supported, "id" | "operations" | "work"> & {
  readonly jobs?: NonNullable<Supported["work"]>;
  readonly handlers: object;
};

type Defined<Services extends GivenServices | Call> = InstallableModule<Services> &
  Required<Pick<InstallableModule<Services>, "operations" | "work">>;

type WorkServices<Work> = Work extends readonly { readonly run: (...args: never[]) => infer Done }[]
  ? Effect.Services<Done>
  : never;
type ServicesOf<Options extends Parts> =
  | (Options["pages"] extends Pages<infer Services, Call> ? Services : never)
  | Effect.Services<Options["attention"]>
  | Effect.Services<Options["waits"]>
  | WorkServices<Options["jobs"]>
  | WorkServices<Options["answers"]>;

/** Give each operation a handler that uses only services supplied to installed modules. */
export function defineAddedModule<
  const Operations extends AnyOperations,
  Done extends Handlers<Operations, GivenServices | Call>,
  const Options extends Parts,
>(
  contract: Contract<string, Operations, Record<string, never>>,
  parts: Options & {
    readonly handlers: Done & { [Name in Exclude<keyof Done, keyof Operations>]: never };
  } & { [Key in Exclude<keyof Options, keyof Parts>]: never },
): Defined<
  Extract<Effect.Services<ReturnType<Done[keyof Done]>> | ServicesOf<Options>, GivenServices>
>;
export function defineAddedModule(
  contract: Contract<string, AnyOperations>,
  parts: Parts & { readonly handlers: Handlers<AnyOperations, GivenServices | Call> },
): Defined<GivenServices | Call> {
  return { ...defineModule(contract, parts), work: parts.jobs ?? [] };
}
