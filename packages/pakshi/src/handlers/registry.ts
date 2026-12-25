import { type Handlers } from "@repo/definition";
import { handlerName, type HandlerKind, type Json } from "@repo/definition/wire";
import type { ValueObject } from "@repo/module/site";

import type { Step } from "./workflows.ts";

type Run = (input: ValueObject) => Promise<Json>;

export type RunWorkflow = (call: {
  readonly input: ValueObject;
  readonly step: Step;
}) => Promise<void>;

type Lists = { -readonly [Kind in keyof Handlers]: Handlers[Kind][number][] };

/** Everything that the Runtime can ask the site's code to do, for the site and its extensions. */
export class HandlerRegistry {
  /** For the definition, which has the names and never the code. */
  readonly listed: Lists = { events: [], jobs: [], actions: [], reports: [], workflows: [] };
  /** What Cloudflare Workflows runs, by the names in `listed`. */
  readonly workflows = new Map<string, RunWorkflow>();
  readonly #runs = new Map<string, Run>();

  add(kind: HandlerKind, name: string, extension: string | null, run: Run) {
    const handler = handlerName(kind, name, extension);
    if (this.#runs.has(handler))
      throw new Error(
        kind === "event"
          ? `${name} already has a handler. Put both in one function.`
          : `There are two of the ${kind} "${name}". Give one of them another name.`,
      );
    this.#runs.set(handler, run);
  }

  async run(handler: string, input: ValueObject) {
    const run = this.#runs.get(handler);
    if (!run) throw new Error(`This version of the site has no handler "${handler}".`);
    return run(input);
  }
}

/** The name of a handler in the definition's lists. */
export const listedName = (extension: string | null, name: string) =>
  extension === null ? name : `${extension}|${name}`;
