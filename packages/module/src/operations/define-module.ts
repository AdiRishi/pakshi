import type { Json } from "@repo/definition/wire";
import * as Effect from "effect/Effect";
import * as Record from "effect/Record";
import * as Schema from "effect/Schema";

import type { Call } from "../calls/call.ts";
import { type Failure, onlyRefusals } from "../calls/failure.ts";
import { decodeInput } from "../calls/input.ts";
import type { Module, Pages } from "../module.ts";
import type { HookAnswer } from "./hook.ts";
import type { AnyOperation, AnyOperations, Contract } from "./operation.ts";
import { type Runnable, runnable } from "./run.ts";

type Handler<One extends AnyOperation, Services> = (
  input: One["input"]["Type"],
) => Effect.Effect<One["output"]["Type"], Failure, Services>;
type Handlers<Operations extends AnyOperations> = {
  readonly [Name in keyof Operations]: Handler<Operations[Name], unknown>;
};
/** What to find out about many at once, before each of them is done by itself. */
type Ahead<Operations extends AnyOperations> = {
  readonly [Name in keyof Operations]?: (
    inputs: readonly Operations[Name]["input"]["Type"][],
  ) => Effect.Effect<void, Failure, unknown>;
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
/** The same for what `answerTo` gives. */
interface AnyHookAnswer {
  readonly hook: string;
  readonly run: object;
}
type ServicesOfPages<All> = All extends Pages<infer Services> ? Services : never;
type ServicesOfWork<Work> = Work extends Runnable<infer Services> | HookAnswer<infer Services>
  ? Services
  : never;

type Parts<Services, Done, Work, Answers, Shown, Before = object> = Omit<
  Module<Services>,
  "id" | "operations" | "work" | "calls" | "staff" | "jobs" | "answers" | "pages" | "pagesInPreview"
> & {
  readonly handlers: Done;
  /**
   * For an operation with `many` that asks somebody outside: does that for all of them in one go, and
   * keeps the answers in `Memory`.
   */
  readonly ahead?: Before;
  /** Its work for later, as in `doing(sendJob, send)`. */
  readonly jobs?: Work;
  /** What it does at the hooks of others, as in `answerTo(accounts, "erased", forget)`. */
  readonly answers?: Answers;
  /** As in `Module`. */
  readonly pages?: Shown;
  readonly pagesInPreview?: Shown;
};

type Defined<Services> = Module<Services> & Required<Pick<Module<Services>, "operations" | "work">>;

type AheadOf<Services> = (
  inputs: readonly AnyOperation["input"]["Type"][],
) => Effect.Effect<void, Failure, Services | Call>;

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
  Before extends Ahead<Operations> = {},
>(
  contract: Contract<Id, Operations>,
  parts: Parts<
    | ServicesOf<Done>
    | ServicesOf<Before>
    | ServicesOfWork<Work[number] | Answers[number]>
    | ServicesOfPages<Shown>,
    Done & { readonly [Name in Exclude<keyof Done, keyof Operations>]: Unknown<Name> },
    Work,
    Answers,
    Shown,
    Before
  >,
): Defined<
  | ServicesOf<Done>
  | ServicesOf<Before>
  | ServicesOfWork<Work[number] | Answers[number]>
  | ServicesOfPages<Shown>
>;
export function defineModule<Name extends string, Services>(
  { id, operations }: Contract<string, Readonly<Record<Name, AnyOperation>>>,
  {
    handlers,
    ahead,
    jobs,
    ...rest
  }: Parts<
    Services,
    Readonly<Record<Name, Handler<AnyOperation, Services>>>,
    readonly Runnable<Services>[],
    readonly HookAnswer<Services>[],
    Pages<Services>,
    Readonly<Partial<Record<Name, AheadOf<Services>>>>
  >,
): Defined<Services> {
  const all = Record.map(
    operations,
    ({ says, who, reads, inPreview, waits, logging, many, ...schemas }, name) => {
      // Another module gives values and no JSON, and they have to fit all the same.
      const check = decodeInput(Schema.toType(schemas.input));
      const decode = decodeInput(schemas.input);
      const before = ahead?.[name];
      return {
        about: { says, who, reads, inPreview, waits, logging, ...(many && { many }) },
        schemas,
        ...runnable(`${id}.${name}`, schemas, handlers[name]),
        runValues: (input: never) => onlyRefusals(Effect.flatMap(check(input), handlers[name])),
        ...(before && {
          ahead: (inputs: readonly Json[]) =>
            onlyRefusals(Effect.flatMap(Effect.forEach(inputs, decode), before)),
        }),
      };
    },
  );
  return { ...rest, id, operations: Object.values(all), work: jobs ?? [] };
}
