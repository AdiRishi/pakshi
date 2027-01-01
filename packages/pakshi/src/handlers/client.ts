import { checkSchedule } from "@repo/definition/check";
import { sha256 } from "@repo/definition/values";
import { type Json, nameWithOwner, wireMoney } from "@repo/definition/wire";
import { authorError, type Fields, type Money, type ValueObject } from "@repo/module/site";

import type { StepPlace } from "../calling/cloudflare-workflows.ts";
import {
  currentContext,
  isInCheck,
  isInQuery,
  originOf,
  runAsCheck,
  workflowsOf,
} from "../calling/context.ts";
import { previewRedirect } from "../calling/redirect.ts";
import { encodeFilter, encodeInput } from "../data/encode.ts";
import { fieldDefinitions } from "../definition/collection-definitions.ts";
import { isRefusal, RefusalError } from "../refusal.ts";
import { collectionOf, type Scope } from "../scope.ts";
import { now } from "../time.ts";
import type { WrittenAudience } from "./audiences.ts";
import { type EventValues, extensionEventAdvice, scopedEvents } from "./events.ts";
import { type HandlerRegistry, type RunWorkflow } from "./registry.ts";
import { eventForHandler } from "./saved-event.ts";
import { needsIn, type StaffMember, staffMemberOf } from "./staff.ts";
import { readFields, type WrittenWebhook } from "./webhooks.ts";
import { workflowInput } from "./workflows.ts";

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
  readonly run: (call: {
    readonly staff: StaffMember;
    readonly refuse: typeof refuseAction;
  }) => Awaitable<string | void>;
}
/** One sentence, or one for each field, by its path. */
type Sentences = string | { readonly [path: string]: string | undefined };
export type WrittenCheck = (call: {
  readonly refuse: (why: Sentences) => never;
}) => Awaitable<void>;
export interface WrittenReport {
  readonly label: string;
  readonly help?: string;
  readonly needs: string | readonly string[];
  readonly columns: Fields;
  readonly rows: (call: { readonly staff: StaffMember }) => Awaitable<readonly ValueObject[]>;
}
export interface WrittenTile {
  readonly label: string;
  readonly needs: string | readonly string[];
  readonly run: (call: { readonly staff: StaffMember }) => Awaitable<{
    readonly value: number | Money;
    readonly to?:
      | { readonly collection: string; readonly where?: ValueObject }
      | { report: string }
      | { page: string };
  }>;
}
export interface WrittenWorkflow {
  readonly input: Fields;
  readonly run: RunWorkflow;
}

function refuseAction(message: string): never {
  throw new RefusalError({ code: "condition", message });
}

/** What a rule says, without the fields that it has nothing to say about. */
function sentencesIn(collection: string, why: Sentences) {
  const all = typeof why === "string" ? { "": why } : why;
  const said = Object.entries(all).flatMap(([path, text]) =>
    text === undefined ? [] : [[path, text] as const],
  );
  if (!said.length || said.some(([, text]) => !text.trim()))
    throw new Error(
      `site.check("${collection}") calls refuse() without a sentence, so nobody would read why. Write one, as in refuse("This day is a holiday.").`,
    );
  return typeof why === "string" ? why : Object.fromEntries(said);
}

/** Asks a rule about one entry. `refuse` ends it, so nobody can forget to return. */
async function verdictOf(collection: string, run: WrittenCheck, entry: ValueObject): Promise<Json> {
  let refused: ReturnType<typeof sentencesIn> | undefined;
  const refuse = (why: Sentences): never => {
    refused ??= sentencesIn(collection, why);
    throw new Error(`site.check("${collection}") refuses this.`);
  };
  try {
    await runAsCheck(() => run({ ...entry, refuse }));
  } catch (error) {
    if (refused === undefined) throw error;
  }
  return refused === undefined ? null : { refused };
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
  const whoAsks = ({ staff }: ValueObject) =>
    // SAFETY: Nobody else can ask for these.
    staffMemberOf(scope, staff as Parameters<typeof staffMemberOf>[1]);

  return {
    on(event: string, handler: WrittenHandler) {
      if (extension !== null && !Object.hasOwn(scopedEvents, event))
        throw new Error(extensionEventAdvice(scope, event));
      // Without types, somebody writes the function alone, as in other tools.
      if (typeof handler !== "object" || !handler.name?.trim())
        throw new Error(
          `Give the handler of ${event} a name, as in site.on("${event}", { name: "Send the receipt", run: async (event) => { ... } }).`,
        );
      const { name, run } = handler;
      registry.addForEvent(event, name, extension, async (input) => {
        await run(eventForHandler(scope, event, input));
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
          const message = await run({ ...call, staff: whoAsks(call), refuse: refuseAction });
          return { message: message ?? null };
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
      return { collection, name, input: input ?? {} };
    },

    check(collection: string, run: WrittenCheck) {
      const { fullName } = collectionOf(scope, collection);
      registry.add("check", collection, extension, async ({ entries }) =>
        Promise.all(
          // SAFETY: The Runtime sends one for each language, also for a record.
          (entries as readonly ValueObject[]).map((one) => verdictOf(collection, run, one)),
        ),
      );
      listed.checks.push(fullName);
    },

    audience(name: string, options: WrittenAudience) {
      const { label, needs, input, recipients, collection, where, to } = options;
      const shared = {
        name: nameWithOwner(name, extension),
        label,
        input: fieldDefinitions(input, extension),
        needs: needsIn(scope, needs),
      };
      if (
        typeof recipients === "function" &&
        collection === undefined &&
        where === undefined &&
        to === undefined
      ) {
        registry.addAudience(name, extension, { scope, kind: "custom", recipients });
        listed.audiences.push({ ...shared, kind: "custom" });
      } else if (recipients === undefined && typeof where === "function" && collection && to) {
        const { fullName } = collectionOf(scope, collection);
        registry.addAudience(name, extension, { scope, kind: "collection", collection, where });
        listed.audiences.push({ ...shared, kind: "collection", collection: fullName, to });
      } else {
        throw new Error(
          `In site.audience("${name}"), supply either collection, where and to together or a recipients function.`,
        );
      }
    },

    report(name: string, { label, help, needs, columns, rows }: WrittenReport) {
      const fields = fieldDefinitions(columns, extension);
      registry.add("report", name, extension, async (call) =>
        (await rows({ staff: whoAsks(call) })).map((row) => encodeInput(name, fields, row)),
      );
      listed.reports.push({
        name: nameWithOwner(name, extension),
        label,
        columns: fields,
        ...(help !== undefined && { help }),
        needs: needsIn(scope, needs),
      });
      return { name, columns };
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
              : "page" in to
                ? { page: to.page }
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
      const { signedWith, once, run } = webhook;
      const missing = [signedWith.secret]
        .flat()
        .filter((secret) => !scope.definition.secrets.includes(secret));
      if (missing.length)
        throw new Error(
          `The webhook ${name} is signed with ${missing.join(" and ")}, which isn't in secrets of defineSite.`,
        );
      if (typeof signedWith.as === "object" && !once)
        throw new Error(
          `Say in once where the ID of a message to the webhook ${name} is, so that one that comes twice runs once. Many services have it in a header, as in once: { header: "X-Shopify-Webhook-Id" }. The ID of an order or a person isn't one: every later message about it would be lost.`,
        );
      const read = async (sent: ValueObject) => {
        // SAFETY: The Runtime gives back what `receive` sent.
        const { body, headers, eventId } = sent as ValueObject & SentMessage;
        const input = await readFields(scope, webhook, body);
        return { input, body, headers: new Headers(headers), eventId };
      };
      registry.add("webhook", name, extension, async (sent) => {
        await run(await read(sent));
        return null;
      });
      registry.add("webhookCheck", name, extension, async (sent) => {
        await read(sent);
        return null;
      });
      registry.webhooks.set(name, webhook);
    },

    workflow(name: string, { input, run }: WrittenWorkflow) {
      const workflow = nameWithOwner(name, extension);
      const fields = fieldDefinitions(input, extension);
      const definition = JSON.stringify(fields, (key, value: Json) => {
        if ((key === "label" || key === "help") && typeof value === "string") return undefined;
        if (!(value instanceof Object) || Array.isArray(value)) return value;
        return Object.fromEntries(
          Object.entries(value).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)),
        );
      });
      const inputVersion = () => sha256(definition);
      // Staff start a run again that has failed, from the step that didn't work.
      registry.add("workflow", name, extension, async (call) => {
        // SAFETY: It is what the site itself told the Runtime when the run failed.
        const { id, from } = call as { readonly id: string; readonly from: StepPlace | null };
        const failed = await workflowsOf(currentContext()).get(id);
        const { status, restarted } = await failed.status();
        if (status === "complete" || restarted) return null;
        if (status !== "errored") throw new Error(`Workflow "${name}" is ${status}.`);
        const restart = failed.restart(from ? { from } : {});
        await Promise.all([restart, currentContext().workflowAttempt?.(true)]);
        return null;
      });
      registry.workflows.set(workflow, {
        run: ({ input, step }) => run({ input: workflowInput(fields, input, workflow), step }),
        inputVersion,
      });
      listed.workflows.push({ name: workflow, input: fields });
      return {
        async start(values: ValueObject, { id }: { readonly id: string }) {
          const context = currentContext();
          if (isInCheck())
            throw authorError(
              "A site.check() can't start a workflow. Start it in site.on(), once the entry is saved.",
              new Error(
                `A site.check() only looks, so it can't start the workflow ${name}. Start it in site.on(), once the entry is saved.`,
              ),
            );
          if (context.onlyLooks) throw previewRedirect(context);
          if (isInQuery())
            throw authorError(
              "A query can't start a workflow. Start it in an action() or a site.on() handler.",
              new Error(
                `A query can run every time the page loads, so it can't start the workflow "${name}". Start it in an action() or a site.on() handler.`,
              ),
            );
          const params = {
            workflow,
            inputVersion: await inputVersion(),
            input: encodeInput(name, fields, values, { workflow: true }),
            origin: originOf(context),
            pressedBy: context.pressedBy,
          };
          // All workflows of a site share one list of IDs, and Cloudflare refuses some texts.
          const run = await sha256(JSON.stringify([workflow, id]));
          const started = workflowsOf(context).createBatch({
            instances: [{ id: run, params }],
          });
          const [{ errors }] = await Promise.all([started, context.workflowAttempt?.(false)]);
          const problem = errors.find(({ code }) => code !== idIsKnown);
          if (problem) throw new Error(`The workflow ${name} didn't start. ${problem.message}`);
        },
      };
    },
  };
}
