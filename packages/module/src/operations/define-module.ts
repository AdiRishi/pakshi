import type * as Effect from "effect/Effect";

import type { Call } from "../calls/call.ts";
import type { Failure } from "../calls/failure.ts";
import type { Module } from "../module.ts";
import type { AnyOperation, AnyOperations, Contract } from "./operation.ts";
import { type Runnable, runnable } from "./run.ts";

type Handler<One extends AnyOperation, Services> = (
  input: One["input"]["Type"],
) => Effect.Effect<One["output"]["Type"], Failure, Services>;
type Handlers<Operations extends AnyOperations> = {
  readonly [Name in keyof Operations]: Handler<Operations[Name], unknown>;
};
type ServicesOf<Done> = {
  [Name in keyof Done]: Done[Name] extends (
    input: never,
  ) => Effect.Effect<infer _Output, infer _Failure, infer Services>
    ? Exclude<Services, Call>
    : never;
}[keyof Done];

/**
 * What `doing` gives, without its services. If they were here as `unknown`, TypeScript would take that
 * for the services of a handler that ends with a generic function.
 */
interface AnyWork {
  readonly name: string;
  readonly run: object;
}
type ServicesOfWork<Work> = Work extends Runnable<infer Services> ? Services : never;

type Parts<Services, Done, Work> = Omit<
  Module<Services>,
  "id" | "operations" | "work" | "calls" | "staff" | "jobs"
> & {
  readonly handlers: Done;
  /** Its work for later, as in `doing(sendJob, send)`. */
  readonly jobs?: Work;
};

/**
 * Joins the parts of a module that work beside the data: a handler for each operation of its
 * contract, and what it keeps. It doesn't compile while a handler is missing.
 */
export function defineModule<
  const Id extends string,
  const Operations extends AnyOperations,
  Done extends Handlers<Operations>,
  const Work extends readonly AnyWork[] = [],
>(
  contract: Contract<Id, Operations>,
  parts: Parts<
    ServicesOf<Done> | ServicesOfWork<Work[number]>,
    Done & { readonly [Name in Exclude<keyof Done, keyof Operations>]: never },
    Work
  >,
): Module<ServicesOf<Done> | ServicesOfWork<Work[number]>>;
export function defineModule<Services>(
  { id, operations }: Contract<string, AnyOperations>,
  {
    handlers,
    jobs,
    ...rest
  }: Parts<
    Services,
    { readonly [name: string]: Handler<AnyOperation, Services> },
    readonly Runnable<Services>[]
  >,
): Module<Services> {
  return {
    ...rest,
    id,
    operations: Object.entries(handlers).flatMap(([name, handler]) => {
      const operation = operations[name];
      return operation ? [{ operation, ...runnable(`${id}.${name}`, operation, handler) }] : [];
    }),
    work: jobs ?? [],
  };
}
