import { checkSchedule } from "@repo/definition/check";
import { sha256 } from "@repo/definition/values";
import { type Json, nameWithOwner, wireMoney } from "@repo/definition/wire";
import type { Fields, Money, ValueObject } from "@repo/module/site";

import type { StepPlace } from "../calling/cloudflare-workflows.ts";
import { currentContext, workflowsOf } from "../calling/context.ts";
import { previewRedirect } from "../calling/redirect.ts";
import { encodeFilter, encodeInput } from "../data/encode.ts";
import { fieldDefinitions } from "../definition/collection-definitions.ts";
import { isObject } from "../page/loosen.ts";
import { readInput } from "../page/read-input.ts";
import { isRefusal } from "../refusal.ts";
import { collectionOf, type Scope } from "../scope.ts";
import { now } from "../time.ts";
import { eventForOwner, type EventValues } from "./events.ts";
import { type HandlerRegistry, type RunWorkflow } from "./registry.ts";
import { needsIn, type StaffMember, staffMemberOf } from "./staff.ts";
import type { WrittenWebhook } from "./webhooks.ts";

type Awaitable<T> = T | Promise<T>;

export interface WrittenHandler {
  readonly name: string;
  readonly run: (event: EventValues) => Awaitable<void>;
}
export interface WrittenJob {
  readonly cron: string;
  readonly run: (job: { readonly now: Date }) => Awaitable<void>;
}
export interface WrittenAction {
  readonly label: string;
  readonly when?: ValueObject;
  readonly confirm?: string;
  readonly needs: string | readonly string[];
  readonly input?: Fields;
  readonly run: (call: { readonly staff: StaffMember }) => Awaitable<string | void>;
}
export interface WrittenReport {
  readonly label: string;
  readonly help?: string;
  readonly needs: string | readonly string[];
  readonly columns: Fields;
  readonly rows: () => Awaitable<readonly ValueObject[]>;
}
export interface WrittenTile {
  readonly label: string;
  readonly needs: string | readonly string[];
  readonly run: (call: { readonly staff: StaffMember }) => Awaitable<{
    readonly value: number | Money;
    readonly to?:
      | { readonly collection: string; readonly where?: ValueObject }
      | { report: string };
  }>;
}
export interface WrittenWorkflow {
  readonly input: Fields;
  readonly run: RunWorkflow;
}

/** What the Runtime keeps of a message until its handler has run. */
interface SentMessage {
  readonly body: Json;
  readonly headers: { readonly [name: string]: string };
  readonly eventId: string;
}

/** Cloudflare's code for an ID that another run has. */
const idIsKnown = 10405;

/** What files in `src/handlers` call when the site starts. */
export function handlersClient(scope: Scope, registry: HandlerRegistry) {
  const { extension } = scope;
  const { listed } = registry;
  /** Those of the site and its extensions. They arrive as they were sent. */
  const own = scope.definition.events ?? {};
  /** The Runtime sends the member of staff with each button and each tile. */
  const whoAsks = ({ staff }: ValueObject) =>
    // SAFETY: Nobody else can ask for these.
    staffMemberOf(scope, staff as Parameters<typeof staffMemberOf>[1]);

  return {
    on(event: string, handler: WrittenHandler) {
      // Without types, somebody writes the function alone, as in other tools.
      if (typeof handler !== "object" || !handler.name?.trim())
        throw new Error(
          `Give the handler of ${event} a name, as in site.on("${event}", { name: "Send the receipt", run: async (event) => { ... } }).`,
        );
      const { name, run } = handler;
      registry.addForEvent(event, name, extension, async (input) => {
        await run(event in own ? input : eventForOwner(scope, input));
        return null;
      });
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
      const { label, when, confirm, needs, input, run } = options;
      const { fullName } = collectionOf(scope, collection);
      registry.add("action", `${collection}.${name}`, extension, async (call): Promise<Json> => {
        try {
          return { message: (await run({ ...call, staff: whoAsks(call) })) ?? null };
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
        needs: needsIn(scope, needs),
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
        needs: needsIn(scope, needs),
      });
    },

    tile(name: string, { label, needs, run }: WrittenTile) {
      registry.add("tile", name, extension, async (call) => {
        const { value, to } = await run({ staff: whoAsks(call) });
        if (typeof value === "number" && !Number.isFinite(value))
          throw new Error(`The tile "${name}" worked out ${value}, which isn't a number.`);
        const report = to && "report" in to ? nameWithOwner(to.report, extension) : undefined;
        if (report !== undefined && !listed.reports.some((one) => one.name === report))
          throw new Error(`The tile "${name}" leads to a report "${report}", and there is none.`);
        return {
          value: typeof value === "number" ? value : wireMoney(value.minorUnits, value.currency),
          to:
            to === undefined
              ? null
              : "report" in to
                ? { report: nameWithOwner(to.report, extension) }
                : {
                    collection: collectionOf(scope, to.collection).fullName,
                    where: encodeFilter(to.collection, to.where ?? {}),
                  },
        };
      });
      listed.tiles.push({
        name: nameWithOwner(name, extension),
        label,
        needs: needsIn(scope, needs),
      });
    },

    webhook(name: string, webhook: WrittenWebhook) {
      if (!/^[a-z0-9][a-z0-9-]*$/u.test(name))
        throw new Error(
          `"${name}" can't name a webhook, because its name is in its address. Use small letters, digits and hyphens.`,
        );
      const { signedWith, input = {}, once, run } = webhook;
      if (!scope.definition.secrets.includes(signedWith.secret))
        throw new Error(
          `The webhook ${name} is signed with ${signedWith.secret}, which isn't in secrets. Add secrets: ["${signedWith.secret}"] to defineSite.`,
        );
      if (typeof signedWith.as === "object" && !once)
        throw new Error(
          `Say what makes a message of the webhook ${name} the same as an earlier one, as in once: { field: "id" }.`,
        );
      const fields = fieldDefinitions(input, extension);
      registry.add("webhook", name, extension, async (sent) => {
        // SAFETY: The Runtime gives back what `receive` sent.
        const { body, headers, eventId } = sent as ValueObject & SentMessage;
        const given = isObject(body) ? body : {};
        await run({
          input: await readInput({ site: scope, reads: "" }, fields, given),
          body,
          headers: new Headers(headers),
          eventId,
        });
        return null;
      });
      registry.webhooks.set(name, webhook);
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
