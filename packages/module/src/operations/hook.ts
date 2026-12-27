import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

import type { Call } from "../calls/call.ts";
import { type Failure, onlyRefusals } from "../calls/failure.ts";
import type { Refusal } from "../refusal.ts";
import type { AnyHook, AnyHooks, AnyOperations, Contract, Hook } from "./operation.ts";
import { type Runnable, runnable } from "./run.ts";

/**
 * A moment at which other modules join in, such as when an account is erased. They do it in the same
 * transaction as whoever tells it. So none of them can wait, and if one refuses, nothing is saved.
 * What may happen afterwards is an event.
 */
export const hook = <const Input extends Schema.Struct.Fields, Output extends Schema.Top>({
  says,
  input,
  output,
  reads = false,
}: {
  /** A sentence for whoever writes a module that joins in. */
  readonly says: string;
  readonly input: Input;
  /** What each module gives back. */
  readonly output: Output;
  /** It only asks the others for something, and nobody saves anything. */
  readonly reads?: boolean;
}): Hook<Input, Output> => ({ says, input: Schema.Struct(input), output, reads });

type Schemas = Pick<AnyHook, "input" | "output">;

/** What one module does at the hook of another. */
export interface HookAnswer<Services> {
  /** Such as "accounts.erased". */
  readonly hook: string;
  /** The modules that have to be done before, if they answer too. */
  readonly after: readonly string[];
  readonly run: (
    input: never,
    /** What the hook says that it takes and gives, for whoever has to send it as JSON. */
    schemas: Schemas,
  ) => Effect.Effect<unknown, Refusal, Services | Call>;
  /** The same for a module that a site added, which is on the other side of a border. */
  readonly runAsJson: Runnable<Services>["run"];
}

/** Says what this module does at a hook, for `answers` of `defineModule`. */
export const answerTo = <Hooks extends AnyHooks, Name extends keyof Hooks & string, Services>(
  { id, hooks }: Contract<string, AnyOperations, Hooks>,
  name: [Hooks] extends [never] ? never : Name,
  handler: (
    input: Hooks[Name]["input"]["Type"],
  ) => Effect.Effect<Hooks[Name]["output"]["Type"], Failure, Services | Call>,
  { after = [] }: { readonly after?: readonly string[] } = {},
): HookAnswer<Services> => ({
  hook: `${id}.${name}`,
  after,
  run: (input) => onlyRefusals(handler(input)),
  // Only then, because what a hook gives back can be something that isn't JSON.
  runAsJson: (input) => {
    const schemas = hooks?.[name];
    if (!schemas) return Effect.die(new Error(`${id} has no hook ${name}.`));
    return runnable<Hooks[Name]["input"]["Type"], Hooks[Name]["output"]["Type"], Services>(
      `${id}.${name}`,
      schemas,
      handler,
    ).run(input);
  },
});

export interface Joined<Services> extends HookAnswer<Services> {
  readonly module: string;
}

/** A misspelled name in `after` would change the order without a word. */
export function checkNames<Services>(
  answers: readonly Joined<Services>[],
  ids: ReadonlySet<string>,
) {
  for (const [module, own] of Map.groupBy(answers, (answer) => answer.module)) {
    const hooks = new Set(own.map(({ hook }) => hook));
    if (hooks.has("accounts.erased") !== hooks.has("accounts.copied"))
      throw new Error(`${module} must answer accounts.copied and accounts.erased together.`);
  }
  for (const { module, hook, after } of answers)
    for (const one of after)
      if (!ids.has(one))
        throw new Error(`${module} answers ${hook} after "${one}", and there is no such module.`);
}

/**
 * Who answers each hook, in the order of the modules, except that whoever another one comes `after`
 * is moved before it. Two that wait for each other stop the Runtime from starting.
 */
export function inTheirOrder<Services>(answers: readonly Joined<Services>[]) {
  const ordered = new Map<string, readonly Joined<Services>[]>();
  for (const [hook, all] of Map.groupBy(answers, (one) => one.hook)) {
    const done = new Set<Joined<Services>>();
    const add = (one: Joined<Services>, waiting: readonly string[]) => {
      if (done.has(one)) return;
      if (waiting.includes(one.module))
        throw new Error(
          `At ${hook}, these modules each come after the other: ${waiting.join(", ")}.`,
        );
      for (const before of all.filter(({ module }) => one.after.includes(module)))
        add(before, [...waiting, one.module]);
      done.add(one);
    };
    for (const one of all) add(one, []);
    ordered.set(hook, [...done]);
  }
  return ordered;
}
