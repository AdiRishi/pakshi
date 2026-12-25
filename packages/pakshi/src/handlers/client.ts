import type { Json } from "@repo/definition";
import { checkSchedule } from "@repo/definition/check";

import { encodeFilter, encodeInput } from "../data/encode.ts";
import type { Fields } from "../data/fields.ts";
import type { ValueObject } from "../data/value.ts";
import { fieldDefinitions } from "../definition/collection-definitions.ts";
import { RefusalError, type RefusalCode } from "../refusal.ts";
import type { StepPlace } from "../runtime/cloudflare-workflows.ts";
import { currentContext, workflowsOf } from "../runtime/context.ts";
import { collectionOf, type Scope } from "../scope.ts";
import { now } from "../time.ts";
import { eventForOwner } from "./events.ts";
import { listedName, type HandlerRegistry, type RunWorkflow } from "./registry.ts";

type Awaitable<T> = T | Promise<T>;

export interface WrittenJob {
  readonly cron: string;
  readonly run: (job: { readonly now: Date }) => Awaitable<void>;
}
export interface WrittenAction {
  readonly label: string;
  readonly when?: ValueObject;
  readonly confirm?: string;
  readonly dealsWithIt?: boolean;
  readonly input?: Fields;
  readonly run: (call: ValueObject) => Awaitable<string | void>;
}
export interface WrittenReport {
  readonly label: string;
  readonly help?: string;
  readonly columns: Fields;
  readonly rows: () => Awaitable<readonly ValueObject[]>;
}
export interface WrittenWorkflow {
  readonly input: Fields;
  readonly run: RunWorkflow;
}

/** Cloudflare's code for an ID that another run has. */
const idIsKnown = 10405;

/** The SHA-256 of a text, for an ID that Cloudflare accepts whatever the text is. */
async function hash(text: string) {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text));
  return new Uint8Array(digest).toHex();
}

/** The refusal that stopped a button. One of the Runtime goes back whole, with its words for staff. */
const refusedAs = ({ cause, code, message }: RefusalError<RefusalCode>): Json => ({
  _tag: "Refusal",
  code,
  message,
  ...cause,
});

/** What files in `src/handlers` call when the site starts. */
export function handlersClient(scope: Scope, registry: HandlerRegistry) {
  const { extension } = scope;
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
      const { label, when, confirm, dealsWithIt, input, run } = options;
      const { fullName } = collectionOf(scope, collection);
      registry.add("action", `${collection}.${name}`, extension, async (call): Promise<Json> => {
        try {
          return { message: (await run(call)) ?? null };
        } catch (error) {
          if (error instanceof RefusalError) return { refused: refusedAs(error) };
          throw error;
        }
      });
      listed.actions.push({
        collection: fullName,
        name: listedName(extension, name),
        label,
        input: fieldDefinitions(input, extension),
        ...(confirm !== undefined && { confirm }),
        ...(dealsWithIt && { dealsWithIt }),
        ...(when && { when: encodeFilter(collection, when) }),
      });
    },

    report(name: string, { label, help, columns, rows }: WrittenReport) {
      const fields = fieldDefinitions(columns, extension);
      registry.add("report", name, extension, async () =>
        (await rows()).map((row) => encodeInput(name, fields, row)),
      );
      listed.reports.push({
        name: listedName(extension, name),
        label,
        columns: fields,
        ...(help !== undefined && { help }),
      });
    },

    workflow(name: string, { input, run }: WrittenWorkflow) {
      const workflow = listedName(extension, name);
      const fields = fieldDefinitions(input, extension);
      // Staff start a run again that has failed, from the step that didn't work.
      registry.add("workflow", name, extension, async (call) => {
        // SAFETY: It is what the site itself told the Runtime when the run failed.
        const { id, from } = call as { readonly id: string; readonly from: StepPlace | null };
        const failed = await workflowsOf(currentContext()).get(id);
        await failed.restart(from ? { from } : {});
        return null;
      });
      registry.workflows.set(workflow, run);
      listed.workflows.push({ name: workflow, input: fields });
      return {
        async start(values: ValueObject, { id }: { readonly id: string }) {
          const context = currentContext();
          if (context.visitor?.preview)
            throw new RefusalError({
              code: "invalid",
              message: "This is a preview, so nothing is started. Close the preview first.",
            });
          const params = {
            workflow,
            input: encodeInput(name, fields, values, { fillIn: true }),
            origin: context.origin,
          };
          // All workflows of a site share one list of IDs.
          const run = await hash(JSON.stringify([workflow, id]));
          const { errors } = await workflowsOf(context).createBatch({
            instances: [{ id: run, params }],
          });
          const problem = errors.find(({ code }) => code !== idIsKnown);
          if (problem) throw new Error(`The workflow ${name} didn't start. ${problem.message}`);
        },
      };
    },
  };
}
