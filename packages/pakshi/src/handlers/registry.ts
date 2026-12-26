import { type Handlers } from "@repo/definition";
import {
  eventHandlerName,
  handlerName,
  type HandlerKind,
  type Json,
  nameWithOwner,
} from "@repo/definition/wire";
import type { ValueObject } from "@repo/module/site";

import { refuseElsewhere } from "./loading.ts";
import type { Step } from "./workflows.ts";

type Run = (input: ValueObject) => Promise<Json>;

export type RunWorkflow = (call: {
  readonly input: ValueObject;
  readonly step: Step;
}) => Promise<void>;

type Lists = { -readonly [Kind in keyof Handlers]-?: NonNullable<Handlers[Kind]>[number][] };

/** Another version of the site can have it, while two of them share the visitors. */
export class UnknownHandler extends Error {}
/** How a site's code adds each of them, after `site.`. */
const methods = {
  event: "on",
  job: "job",
  action: "studio.button",
  check: "check",
  report: "studio.report",
  tile: "studio.tile",
  workflow: "workflow",
  provider: "email or site.payments",
} as const satisfies { readonly [Kind in HandlerKind]: string };

/** Everything that the Runtime can ask the site's code to do, for the site and its extensions. */
export class HandlerRegistry {
  /** For the definition, which has the names and never the code. */
  readonly listed: Lists = {
    events: [],
    jobs: [],
    actions: [],
    checks: [],
    reports: [],
    tiles: [],
    workflows: [],
  };
  /** What Cloudflare Workflows runs, by the names in `listed`. */
  readonly workflows = new Map<string, RunWorkflow>();
  readonly #runs = new Map<string, Run>();

  add(kind: Exclude<HandlerKind, "event">, name: string, extension: string | null, run: Run) {
    if (name.includes("/"))
      throw new Error(`"${name}" can't name a handler. Write it without a slash.`);
    this.#set(kind, handlerName(kind, name, extension), extension, run, () =>
      kind === "check"
        ? `There are two of site.check("${name}"). Write both rules into one.`
        : `There are two of site.${methods[kind]} with the name "${name}". Give one of them another name.`,
    );
  }

  /** One of those that hear an event. */
  addForEvent(event: string, name: string, extension: string | null, run: Run) {
    const listed = { event: nameWithOwner(event, extension), name };
    this.#set(
      "event",
      eventHandlerName(listed),
      extension,
      run,
      () => `Two handlers of ${event} have the name "${name}". Give one of them another name.`,
    );
    this.listed.events.push(listed);
  }

  #set(
    kind: HandlerKind,
    handler: string,
    extension: string | null,
    run: Run,
    describeSecond: () => string,
  ) {
    // An extension adds its own while `defineSite` runs, and so does a provider.
    if (extension === null && kind !== "provider") refuseElsewhere(methods[kind]);
    if (this.#runs.has(handler)) throw new Error(describeSecond());
    this.#runs.set(handler, run);
  }

  async run(handler: string, input: ValueObject) {
    const run = this.#runs.get(handler);
    if (!run) throw new UnknownHandler(`This version of the site has no handler "${handler}".`);
    return run(input);
  }
}
