import { type Handlers } from "@repo/definition";
import {
  eventHandlerName,
  handlerName,
  type HandlerKind,
  type Json,
  nameWithOwner,
} from "@repo/definition/wire";
import type { JsonObject, ValueObject } from "@repo/module/site";

import { decodeObject } from "../data/decode.ts";
import type { AudienceSelector } from "./audiences.ts";
import { refuseElsewhere } from "./loading.ts";
import { printUnsent } from "./outgoing.ts";
import type { WrittenWebhook } from "./webhooks.ts";
import type { Step } from "./workflows.ts";

type Run = (input: JsonObject) => Promise<Json>;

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
    audiences: [],
    checks: [],
    reports: [],
    tiles: [],
    pages: [],
    workflows: [],
  };
  /** Selection needs a scoped reader and can yield results, so it cannot run as a JSON handler. */
  readonly audiences = new Map<string, AudienceSelector>();
  /** What Cloudflare Workflows runs, by the names in `listed`. */
  readonly workflows = new Map<string, { run: RunWorkflow; inputVersion: () => Promise<string> }>();
  /** What other services call, by the name in the address. */
  readonly webhooks = new Map<string, WrittenWebhook>();
  /** What happens to a message for another service where nothing is sent. A test keeps them. */
  tellUnsent = printUnsent;
  readonly #runs = new Map<string, Run>();

  add(
    kind: Exclude<HandlerKind, "event" | "audience">,
    name: string,
    extension: string | null,
    run: (input: ValueObject) => Promise<Json>,
  ) {
    checkName(name);
    // Webhooks preserve arbitrary JSON. Invoice providers receive the issued document with wire amounts.
    const raw =
      kind === "webhook" ||
      kind === "webhookCheck" ||
      (kind === "provider" && (name.startsWith("webhooks.") || name.startsWith("invoice.")));
    this.#set(
      this.#runs,
      kind,
      handlerName(kind, name, extension),
      extension,
      raw ? run : (input) => run(decodeObject(input)),
      () => `There are two of the ${kind} "${name}". Give one of them another name.`,
    );
  }

  addAudience(name: string, extension: string | null, selector: AudienceSelector) {
    checkName(name);
    this.#set(
      this.audiences,
      "audience",
      nameWithOwner(name, extension),
      extension,
      selector,
      () => `Two audiences have the name "${name}". Rename one of them.`,
    );
  }

  /** One of those that hear an event. */
  addForEvent(event: string, name: string, extension: string | null, run: Run) {
    const listed = { event: nameWithOwner(event, extension), name };
    this.#set(
      this.#runs,
      "event",
      eventHandlerName(listed),
      extension,
      run,
      () => `Two handlers of ${event} have the name "${name}". Give one of them another name.`,
    );
    this.listed.events.push(listed);
  }

  #set<T>(
    handlers: Map<string, T>,
    kind: HandlerKind,
    handler: string,
    extension: string | null,
    run: T,
    describeSecond: () => string,
  ) {
    // An extension adds its own while `defineSite` runs, and so does a provider.
    if (extension === null && kind !== "provider") refuseElsewhere(kind === "event" ? "on" : kind);
    if (handlers.has(handler)) throw new Error(describeSecond());
    handlers.set(handler, run);
  }

  async run(handler: string, input: JsonObject) {
    const run = this.#runs.get(handler);
    if (!run) throw new UnknownHandler(`This version of the site has no handler "${handler}".`);
    return run(input);
  }
}

function checkName(name: string) {
  if (name.includes("/"))
    throw new Error(`"${name}" can't name a handler. Write it without a slash.`);
}
