import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";

import { Call } from "../calls/call.ts";
import { Database, InTransaction } from "../database/database.ts";
import type { Module } from "../module.ts";
import type { Refusal } from "../refusal.ts";
import { blaming, inOneGo } from "./in-one-go.ts";
import type { AnyOperation, AnyOperations, Contract } from "./operation.ts";
import type { RunnableOperation } from "./run.ts";

/** What the contract says that it takes. */
type Input = AnyOperation["input"]["Type"];
type Work = Effect.Effect<unknown, Refusal, Call | Database>;

/**
 * All modules of the Runtime, for one that needs another. Use it through `ask`.
 *
 * @effect-expect-leaking Call Database
 */
export class Modules extends Context.Service<
  Modules,
  { readonly ask: (operation: string, input: Input) => Work }
>()("@repo/module/Modules") {
  /** Whoever gives this also gives all that these modules need. */
  static readonly layer = <Services>(modules: readonly Module<Services>[]) => {
    const operations = new Map(
      modules.flatMap((one) =>
        (one.operations ?? []).map((operation) => [
          operation.name,
          { ...operation, module: one.id },
        ]),
      ),
    );
    return Layer.succeed(Modules, {
      ask: (name, input) => {
        const operation = operations.get(name);
        return operation
          ? withServices<Services>(asked(operation, input))
          : Effect.die(new Error(`No module here has the operation ${name}.`));
      },
    });
  };
}

/** A module acts for the business, whoever asked it. `staff` still says who that was. */
const forTheBusiness = <A, E, R>(work: Effect.Effect<A, E, R>) =>
  Effect.updateService(work, Call, (call) => ({ ...call, actor: "business" as const }));

const withServices = <Services>(
  work: Effect.Effect<unknown, Refusal, Services | Call | Database>,
): Work =>
  Effect.contextWith((context: Context.Context<Call | Database>) =>
    // SAFETY: Each door runs its work with the services of all modules, as `layer` asks for.
    Effect.provideContext(work, context as Context.Context<Services | Call | Database>),
  );

const asked = Effect.fnUntraced(function* <Services>(
  { name, about, module, runValues }: RunnableOperation<Services> & { readonly module: string },
  input: Input,
) {
  const isInside = yield* InTransaction;
  if (about.waits && isInside)
    return yield* Effect.die(
      new Error(`${name} waits, so nobody can ask for it in a transaction. Ask before it starts.`),
    );
  const part = { module, doing: name };
  // SAFETY: `ask` takes the input from the contract that this operation belongs to.
  const work = blaming(part, forTheBusiness(runValues(input as never))).pipe(Effect.withSpan(name));
  // One that only reads is in one go here too, so that it is named if it waits.
  return yield* about.waits || (about.reads && !isInside) ? work : inOneGo(part, work);
});

/**
 * Asks another module for one of its operations. Inside a transaction it is a part of it, and if it
 * refuses, only what it wrote itself is undone. So let a refusal pass, unless you can go on without.
 */
export const ask = <Operations extends AnyOperations, Name extends keyof Operations & string>(
  { id }: Contract<string, Operations>,
  name: Name,
  input: Operations[Name]["input"]["Type"],
): Effect.Effect<Operations[Name]["output"]["Type"], Refusal, Modules | Call | Database> =>
  // SAFETY: `defineModule` has checked the handler against this contract.
  Effect.flatMap(Modules, (modules) => modules.ask(`${id}.${name}`, input)) as Effect.Effect<
    Operations[Name]["output"]["Type"],
    Refusal,
    Modules | Call | Database
  >;
