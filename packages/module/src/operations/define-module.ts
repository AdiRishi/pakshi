import type * as Effect from "effect/Effect";
import * as Record from "effect/Record";

import type { Call } from "../calls/call.ts";
import type { Failure } from "../calls/failure.ts";
import type { Module, Pages } from "../module.ts";
import type { HookAnswer } from "./hook.ts";
import type { RetryJob, Work as JobWork } from "./job.ts";
import type { AnyOperation, AnyOperations, Contract } from "./operation.ts";
import { keeping } from "./recorded.ts";
import { runnable, checkedHandler } from "./run.ts";

type Handler<One extends AnyOperation, Services> = (
  input: One["input"]["Type"],
) => Effect.Effect<One["output"]["Type"], Failure, Services>;
export type Handlers<Operations extends AnyOperations, Services = unknown> = {
  readonly [Name in keyof Operations]: Handler<Operations[Name], Services>;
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
  readonly payloadVersion: string;
  readonly name: string;
  readonly run: object;
}
/** The same for what `answerTo` gives. */
interface AnyHookAnswer {
  readonly hook: string;
  readonly run: object;
}
type ServicesOfPages<All> = All extends Pages<infer Services> ? Services : never;
type ServicesOfWork<Work> = Work extends
  | JobWork<infer Services, RetryJob>
  | HookAnswer<infer Services>
  ? Services
  : never;

type Parts<Services, Done, Work, Answers, Shown> = Omit<
  Module<Services>,
  "id" | "operations" | "work" | "calls" | "staff" | "jobs" | "answers" | "pages" | "pagesInPreview"
> & {
  readonly handlers: Done;
  /** Its work for later, as in `doing(sendJob, send)`. */
  readonly jobs?: Work;
  /** What it does at the hooks of others, as in `answerTo(accounts, "erased", forget)`. */
  readonly answers?: Answers;
  /** As in `Module`. */
  readonly pages?: Shown;
  readonly pagesInPreview?: Shown;
};

type Defined<Services> = Module<Services> & Required<Pick<Module<Services>, "operations" | "work">>;

/** Says so where the handler stands. */
type Unknown<Name> = `The contract has no operation "${Name & string}".`;

/**
 * Joins the parts of a module that work beside the data: a handler for each operation of its
 * contract, and what it keeps. It doesn't compile while a handler is missing.
 */
export function defineModule<
  const Id extends string,
  const Operations extends AnyOperations,
  Done extends Handlers<Operations>,
  const Work extends readonly AnyWork[] = [],
  const Answers extends readonly AnyHookAnswer[] = [],
  Shown extends object = never,
>(
  contract: Contract<Id, Operations>,
  parts: Parts<
    ServicesOf<Done> | ServicesOfWork<Work[number] | Answers[number]> | ServicesOfPages<Shown>,
    Done & { readonly [Name in Exclude<keyof Done, keyof Operations>]: Unknown<Name> },
    Work,
    Answers,
    Shown
  >,
): Defined<
  ServicesOf<Done> | ServicesOfWork<Work[number] | Answers[number]> | ServicesOfPages<Shown>
>;
export function defineModule<Name extends string, Services>(
  { id, operations }: Contract<string, Readonly<Record<Name, AnyOperation>>>,
  {
    handlers,
    jobs,
    ...rest
  }: Parts<
    Services,
    Readonly<Record<Name, Handler<AnyOperation, Services>>>,
    NonNullable<Module<Services>["work"]>,
    readonly HookAnswer<Services>[],
    Pages<Services>
  >,
): Defined<Services> {
  const all = Record.map(
    operations,
    ({ says, who, reads, inPreview, waits, logging, many, recorded, ...schemas }, name) => {
      const operation = `${id}.${name}`;
      const handler =
        recorded === undefined ? handlers[name] : keeping(operation, recorded, handlers[name]);
      return {
        about: {
          says,
          who,
          reads,
          inPreview,
          waits,
          logging,
          ...(many && { many }),
          ...(recorded !== undefined && { recorded }),
        },
        schemas,
        ...runnable(operation, schemas, handler),
        runValues: checkedHandler(schemas.input, handler),
      };
    },
  );
  return { ...rest, id, operations: Object.values(all), work: jobs ?? [] };
}
