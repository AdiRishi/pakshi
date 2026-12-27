import type { Json } from "@repo/definition/wire";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";

import { Call } from "../calls/call.ts";
import { Database, InTransaction } from "../database/database.ts";
import type { Module } from "../module.ts";
import { Refusal } from "../refusal.ts";
import { checkNames, inTheirOrder, type Joined } from "./hook.ts";
import { blaming, inOneGo } from "./in-one-go.ts";
import {
  type AnyHooks,
  type AnyOperation,
  type AnyOperations,
  type Contract,
  isForAdded,
} from "./operation.ts";
import type { RunnableOperation } from "./run.ts";

type Schemas = Pick<AnyOperation, "input" | "output">;
/** What the contract says that it takes. */
type Input = AnyOperation["input"]["Type"];
type Work<Output> = Effect.Effect<Output, Refusal, Call | Database>;

/**
 * All modules of the Runtime, for one that needs another. Use it through `ask` and `tell`.
 *
 * @effect-expect-leaking Call Database
 */
export class Modules extends Context.Service<
  Modules,
  {
    readonly ask: (operation: string, input: Input, schemas: Schemas) => Work<unknown>;
    /** The same for a module that a site added, which has its own schemas. */
    readonly askAsJson: (operation: string, input: Json) => Work<Json>;
    readonly tell: (
      hook: string,
      input: Input,
      how: Schemas & { readonly reads: boolean },
    ) => Work<readonly unknown[]>;
  }
>()("@repo/module/Modules") {
  /** Whoever gives this also gives all that these modules need. */
  static readonly layer = <Services>(
    modules: readonly Module<Services>[],
    /** A test can open some modules without those that they name in `after`. */
    { areAll }: { readonly areAll: boolean },
  ) => {
    const operations = new Map<string, RunnableOperation<Services> & { readonly module: string }>();
    for (const { id: module, operations: own = [] } of modules)
      for (const operation of own) {
        const other = operations.get(operation.name);
        if (other)
          throw new Error(
            `Both ${other.module} and ${module} have the operation ${operation.name}.`,
          );
        operations.set(operation.name, { ...operation, module });
      }
    const all = modules.flatMap(({ id, answers = [] }) =>
      answers.map((answer) => ({ ...answer, module: id })),
    );
    if (areAll) checkNames(all, new Set(modules.map(({ id }) => id)));
    const answers = inTheirOrder(all);
    const optional = new Set(modules.filter(({ installWhen }) => installWhen).map(({ id }) => id));
    const find = Effect.fnUntraced(function* (name: string) {
      const operation = operations.get(name);
      if (!operation)
        return yield* Effect.die(new Error(`No module here has the operation ${name}.`));
      if (optional.has(operation.module) && !(yield* Database).hasModule(operation.module))
        return yield* new Refusal({
          code: "invalid",
          message: `This site doesn't use ${operation.module}.`,
        });
      return operation;
    });
    return Layer.succeed(Modules, {
      ask: (name, input) =>
        Effect.flatMap(find(name), (operation) =>
          withServices<unknown, Services>(
            // SAFETY: `ask` takes the input from the contract that this operation belongs to.
            asked(operation, operation.runValues(input as never)),
          ),
        ),
      askAsJson: (name, input) =>
        Effect.flatMap(find(name), (operation) =>
          isForAdded(operation.about.who)
            ? withServices<Json, Services>(asked(operation, operation.run(input)))
            : Effect.die(
                new Error(`${name} is only for staff, so no module that a site added can ask.`),
              ),
        ),
      tell: (hook, input, how) =>
        withServices<readonly unknown[], Services>(
          told(answers.get(hook) ?? [], input, how, optional),
        ),
    });
  };
}

/** A module acts for the business, whoever asked it. `staff` still says who that was. */
const forTheBusiness = <A, E, R>(work: Effect.Effect<A, E, R>) =>
  Effect.updateService(work, Call, (call) => ({ ...call, actor: "business" as const }));

const withServices = <Output, Services>(
  work: Effect.Effect<Output, Refusal, Services | Call | Database>,
): Work<Output> =>
  Effect.contextWith((context: Context.Context<Call | Database>) =>
    // SAFETY: Each door runs its work with the services of all modules, as `layer` asks for.
    Effect.provideContext(work, context as Context.Context<Services | Call | Database>),
  );

const asked = Effect.fnUntraced(function* <Output, Services>(
  { name, about, module }: RunnableOperation<Services> & { readonly module: string },
  doing: Effect.Effect<Output, Refusal, Services | Call>,
) {
  const isInside = yield* InTransaction;
  if (about.waits && isInside)
    return yield* Effect.die(
      new Error(`${name} waits, so nobody can ask for it in a transaction. Ask before it starts.`),
    );
  const part = { module, doing: name };
  const work = blaming(part, forTheBusiness(doing)).pipe(Effect.withSpan(name));
  // One that only reads is in one go here too, so that it is named if it waits.
  return yield* about.waits || (about.reads && !isInside) ? work : inOneGo(part, work);
});

/** Every module does its part in one go, so that it is named if it waits, and then all is one. */
const told = Effect.fnUntraced(function* <Services>(
  answers: readonly Joined<Services>[],
  input: Input,
  { reads, ...schemas }: Schemas & { readonly reads: boolean },
  optional: ReadonlySet<string>,
) {
  const { hasModule } = yield* Database;
  const installed = answers.filter(({ module }) => !optional.has(module) || hasModule(module));
  const [first] = installed;
  if (!first) return [];
  const isInOneGo = !reads || (yield* InTransaction);
  const all = Effect.forEach(installed, ({ module, hook, run }) => {
    const part = { module, doing: hook };
    // SAFETY: `tell` takes the input from the contract that this hook belongs to.
    const work = blaming(part, forTheBusiness(run(input as never, schemas))).pipe(
      Effect.withSpan(`${hook} ${module}`),
    );
    return isInOneGo ? inOneGo(part, work) : work;
  });
  const [owner = ""] = first.hook.split(".");
  return yield* isInOneGo ? inOneGo({ module: owner, doing: first.hook }, all) : all;
});

/**
 * Asks another module for one of its operations. Inside a transaction it is a part of it, and if it
 * refuses, only what it wrote itself is undone. So let a refusal pass, unless you can go on without.
 *
 * It acts for the business, so nobody checks its `who`. Before you ask for something that a person has
 * to be allowed to do, check whoever is behind it, with the code from their app where it needs one:
 *
 * ```ts
 * yield* checkPerson("payments.refund");
 * ```
 */
export const ask = <Operations extends AnyOperations, Name extends keyof Operations & string>(
  { id, operations }: Contract<string, Operations>,
  name: Name,
  input: Operations[Name]["input"]["Type"],
): Effect.Effect<Operations[Name]["output"]["Type"], Refusal, Modules | Call | Database> =>
  // SAFETY: `defineModule` has checked the handler against this contract.
  Effect.flatMap(Modules, (modules) => {
    const operation = operations[name];
    return operation
      ? modules.ask(`${id}.${name}`, input, operation)
      : Effect.die(new Error(`${id} has no operation ${name}.`));
  }) as Effect.Effect<Operations[Name]["output"]["Type"], Refusal, Modules | Call | Database>;

/**
 * Lets the other modules join in at a hook of this one, and gives what each of them answers. If one
 * refuses, nothing is saved of what any of them did. Let the refusal pass, so that yours isn't either.
 */
export const tell = <Hooks extends AnyHooks, Name extends keyof Hooks & string>(
  { id, hooks }: Contract<string, AnyOperations, Hooks>,
  name: Name,
  input: Hooks[Name]["input"]["Type"],
): Effect.Effect<readonly Hooks[Name]["output"]["Type"][], Refusal, Modules | Call | Database> =>
  // SAFETY: `answerTo` has checked each handler against this contract.
  Effect.flatMap(Modules, (modules) => {
    const hook = hooks?.[name];
    return hook
      ? modules.tell(`${id}.${name}`, input, hook)
      : Effect.die(new Error(`${id} has no hook ${name}.`));
  }) as Effect.Effect<readonly Hooks[Name]["output"]["Type"][], Refusal, Modules | Call | Database>;
