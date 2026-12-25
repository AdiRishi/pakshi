import type { Json } from "@repo/definition";
import { checkSchedule } from "@repo/definition/check";

import { encodeFields, encodeFilter } from "../data/encode.ts";
import type { Fields } from "../data/fields.ts";
import type { ValueObject } from "../data/value.ts";
import { fieldDefinitions } from "../definition/collection-definitions.ts";
import { RefusalError } from "../refusal.ts";
import { collectionOf, type Scope } from "../scope.ts";
import { now } from "../time.ts";
import { eventForOwner } from "./events.ts";
import { listedName, type HandlerRegistry } from "./registry.ts";

type Awaitable<T> = T | Promise<T>;

export interface WrittenJob {
  readonly cron: string;
  readonly run: (job: { readonly now: Date }) => Awaitable<void>;
}
export interface WrittenAction {
  readonly label: string;
  readonly when?: ValueObject;
  readonly confirm?: string;
  readonly input?: Fields;
  readonly run: (call: ValueObject) => Awaitable<string | void>;
}
export interface WrittenReport {
  readonly label: string;
  readonly help?: string;
  readonly columns: Fields;
  readonly rows: () => Awaitable<readonly ValueObject[]>;
}

/** What files in `src/handlers` call when the site starts. */
export function handlersClient(scope: Scope, registry: HandlerRegistry) {
  const { extension, ask } = scope;
  const { listed } = registry;

  return {
    on(event: string, run: (event: ValueObject) => Awaitable<void>) {
      registry.add("event", event, extension, async (input) => {
        await run(eventForOwner(scope, input));
        return null;
      });
      listed.events.push(listedName(extension, event));
    },

    job(name: string, { cron, run }: WrittenJob) {
      const [problem] = checkSchedule(name, cron);
      if (problem !== undefined) throw new Error(problem);
      registry.add("job", name, extension, async () => {
        await run({ now: now() });
        return null;
      });
      listed.jobs.push({ name: listedName(extension, name), cron });
    },

    action(collection: string, name: string, options: WrittenAction) {
      const { label, when, confirm, input, run } = options;
      const { fullName } = collectionOf(scope, collection);
      registry.add("action", `${collection}.${name}`, extension, async (call): Promise<Json> => {
        try {
          return { message: (await run(call)) ?? null };
        } catch (error) {
          if (error instanceof RefusalError) return { refused: error.message };
          throw error;
        }
      });
      listed.actions.push({
        collection: fullName,
        name: listedName(extension, name),
        label,
        input: fieldDefinitions(input, extension),
        ...(confirm !== undefined && { confirm }),
        ...(when && { when: encodeFilter(collection, when) }),
      });
    },

    report(name: string, { label, help, columns, rows }: WrittenReport) {
      const fields = fieldDefinitions(columns, extension);
      registry.add("report", name, extension, async () => {
        const files: File[] = [];
        const encoded = (await rows()).map((row) => encodeFields(fields, row, { name, files }));
        if (files.length) throw new Error(`The report ${name} can only show files that are saved.`);
        return encoded;
      });
      listed.reports.push({
        name: listedName(extension, name),
        label,
        columns: fields,
        ...(help !== undefined && { help }),
      });
    },

    workflow(name: string, { input }: { readonly input: Fields }) {
      if (listed.workflows.some((workflow) => workflow.name === name))
        throw new Error(`There are two of the workflow "${name}". Give one of them another name.`);
      const fields = fieldDefinitions(input);
      listed.workflows.push({ name, input: fields });
      return {
        async start(values: ValueObject, { id }: { readonly id: string }) {
          const files: File[] = [];
          const encoded = encodeFields(fields, values, { name, files });
          return ask<void>("workflows.start", { workflow: name, id, input: encoded }, files);
        },
      };
    },
  };
}
