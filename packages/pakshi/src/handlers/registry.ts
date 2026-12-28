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
import { printUnsent } from "./outgoing.ts";
import type { WrittenWebhook } from "./webhooks.ts";
import type { Step } from "./workflows.ts";

type Run = (input: ValueObject) => Promise<Json>;

export type RunWorkflow = (call: {
  readonly input: ValueObject;
  readonly step: Step;
}) => Promise<void>;

type Lists = {
  -readonly [Kind in Exclude<keyof Handlers, "webhooks">]-?: NonNullable<Handlers[Kind]>[number][];
};

/** Another version of the site can have it, while two of them share the visitors. */
export class UnknownHandler extends Error {}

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
    pages: [],
    workflows: [],
  };
  /** What Cloudflare Workflows runs, by the names in `listed`. */
  readonly workflows = new Map<string, { run: RunWorkflow; inputVersion: () => Promise<string> }>();
  /** What other services call, by the name in the address. */
  readonly webhooks = new Map<string, WrittenWebhook>();
  /** What happens to a message for another service where nothing is sent. A test keeps them. */
  tellUnsent = printUnsent;
  readonly #runs = new Map<string, Run>();

  add(kind: Exclude<HandlerKind, "event">, name: string, extension: string | null, run: Run) {
    if (name.includes("/"))
      throw new Error(`"${name}" can't name a handler. Write it without a slash.`);
    this.#set(
      kind,
      handlerName(kind, name, extension),
      extension,
      run,
      () => `There are two of the ${kind} "${name}". Give one of them another name.`,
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
    if (extension === null && kind !== "provider") refuseElsewhere(kind === "event" ? "on" : kind);
    if (this.#runs.has(handler)) throw new Error(describeSecond());
    this.#runs.set(handler, run);
  }

  /** For a message of another service or to one. It can have an object that looks like a value of Pakshi. */
  takesJson(handler: string) {
    return [
      handlerName("webhook", ""),
      handlerName("webhookCheck", ""),
      handlerName("provider", "webhooks."),
    ].some((kind) => handler.startsWith(kind));
  }

  async run(handler: string, input: ValueObject) {
    const run = this.#runs.get(handler);
    if (!run) throw new UnknownHandler(`This version of the site has no handler "${handler}".`);
    return run(input);
  }
}
