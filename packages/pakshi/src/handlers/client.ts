import { type Area, type Permission } from "@repo/definition";
import { checkSchedule } from "@repo/definition/check";
import { sha256 } from "@repo/definition/values";
import { type Json, nameWithOwner } from "@repo/definition/wire";
import type { Fields, ValueObject } from "@repo/module/site";

import type { StepPlace } from "../calling/cloudflare-workflows.ts";
import { currentContext, workflowsOf } from "../calling/context.ts";
import { previewRedirect } from "../calling/redirect.ts";
import { encodeFilter, encodeInput } from "../data/encode.ts";
import { fieldDefinitions } from "../definition/collection-definitions.ts";
import { isRefusal } from "../refusal.ts";
import { collectionOf, type Scope } from "../scope.ts";
import { now } from "../time.ts";
import { eventForOwner, type EventValues } from "./events.ts";
import { type HandlerRegistry, type RunWorkflow } from "./registry.ts";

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
  readonly needs?: Permission;
  readonly input?: Fields;
  readonly run: (call: ValueObject) => Awaitable<string | void>;
}
export interface WrittenReport {
  readonly label: string;
  readonly help?: string;
  readonly needs?: Area;
  readonly columns: Fields;
  readonly rows: () => Awaitable<readonly ValueObject[]>;
}
export interface WrittenWorkflow {
  readonly input: Fields;
  readonly run: RunWorkflow;
}

/** Cloudflare's code for an ID that another run has. */
const idIsKnown = 10405;

/** What files in `src/handlers` call when the site starts. */
export function handlersClient(scope: Scope, registry: HandlerRegistry) {
  const { extension } = scope;
  const { listed } = registry;

  return {
    on(event: string, run: (event: EventValues) => Awaitable<void>) {
      registry.add("event", event, extension, async (input) => {
        await run(eventForOwner(scope, input));
        return null;
      });
      listed.events.push(nameWithOwner(event, extension));
    },

    job(name: string, { cron, run }: WrittenJob) {
      const [problem] = checkSchedule(name, cron);
      if (problem !== undefined) throw new Error(problem);
      registry.add("job", name, extension, async () => {
        await run({ now: now() });
        return null;
      });
      listed.jobs.push({ name: nameWithOwner(name, extension), cron });
    },

    action(collection: string, name: string, options: WrittenAction) {
      const { label, when, confirm, dealsWithIt, needs, input, run } = options;
      const { fullName } = collectionOf(scope, collection);
      registry.add("action", `${collection}.${name}`, extension, async (call): Promise<Json> => {
        try {
          return { message: (await run(call)) ?? null };
        } catch (error) {
          if (isRefusal(error)) return { refused: { ...error.cause } };
          throw error;
        }
      });
      listed.actions.push({
        collection: fullName,
        name: nameWithOwner(name, extension),
        label,
        input: fieldDefinitions(input, extension),
        ...(confirm !== undefined && { confirm }),
        ...(dealsWithIt && { dealsWithIt }),
        ...(needs && { needs }),
        ...(when && { when: encodeFilter(collection, when) }),
      });
    },

    report(name: string, { label, help, needs, columns, rows }: WrittenReport) {
      const fields = fieldDefinitions(columns, extension);
      registry.add("report", name, extension, async () =>
        (await rows()).map((row) => encodeInput(name, fields, row)),
      );
      listed.reports.push({
        name: nameWithOwner(name, extension),
        label,
        columns: fields,
        ...(help !== undefined && { help }),
        ...(needs && { needs }),
      });
    },

    workflow(name: string, { input, run }: WrittenWorkflow) {
      const workflow = nameWithOwner(name, extension);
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
          if (context.onlyLooks) throw previewRedirect(context);
          const params = {
            workflow,
            input: encodeInput(name, fields, values, { fillIn: true }),
            origin: context.origin,
            pressedBy: context.pressedBy,
          };
          // All workflows of a site share one list of IDs, and Cloudflare refuses some texts.
          const run = await sha256(JSON.stringify([workflow, id]));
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
