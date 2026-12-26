import type { SiteCaller } from "@repo/definition/hosting";
import { type Json, visitorCookieName } from "@repo/definition/wire";
import { connectToRuntime } from "@repo/local/runtime-client";
import type {
  Fields,
  JsonObject,
  KeptAs,
  Money,
  New,
  Say,
  TurnedOff,
  ValueObject,
} from "@repo/module/site";
import { createStaffClient } from "@repo/staff-client";
import { runWithStartContext } from "@tanstack/start-storage-context";

import { callerOf } from "./calling/calls.ts";
import type { CloudflareStep, RunEvent, WorkflowsBinding } from "./calling/cloudflare-workflows.ts";
import { contextOf, runIn, type Visitor } from "./calling/context.ts";
import { leaveCookies, signInOf, visitorOf } from "./calling/cookies.ts";
import { decode } from "./data/decode.ts";
import { encodeFields } from "./data/encode.ts";
import { type FilesOfTexts, partsOfSite, type AnySite } from "./define-site.ts";
import { accountsSystem, encodeAccount, signInPath, type Account } from "./features/accounts.ts";
import type { Unsent } from "./handlers/outgoing.ts";
import { sign } from "./handlers/signatures.ts";
import { addressOfWebhook } from "./handlers/webhooks.ts";
import type { Duration } from "./handlers/workflows.ts";
import type { FormAnswer } from "./react/form.tsx";
import { problemWith, RefusalError } from "./refusal.ts";
import { collectionOf } from "./scope.ts";
import type { Site } from "./site.ts";
import { cookiesOf } from "./testing/cookies.ts";
import type { Differs } from "./testing/differs.ts";
import { millisecondsOf } from "./testing/duration.ts";
import { fillInForm } from "./testing/form-inputs.ts";
import { formatTexts } from "./testing/formatted-text.ts";
import { type PutOnline, shopAsStaff, type TestShop } from "./testing/shop.ts";
import { WorkflowRuns } from "./testing/workflow-runs.ts";
import { moveClock, now, startOf } from "./time.ts";
import { createSiteWorker, type SiteBindings } from "./worker.ts";
import { beginWork } from "./worker/log.ts";

type DefinitionOf<S> = S extends Site<infer D> ? D : never;
type DataOf<S> = DefinitionOf<S>["data"];
type FieldsIn<C> = C extends { readonly fields: infer F extends Fields } ? F : never;
/** What staff write: content and singles. */
type WrittenByStaff<S> = {
  [N in keyof DataOf<S>]: DataOf<S>[N] extends { readonly made: "content" | "single" } ? N : never;
}[keyof DataOf<S>] &
  string;
/** The fields of a form that a visitor fills in. */
type Sent<F extends Fields> = Omit<F, KeptAs<"hidden", F>>;
/** What staff approve before everybody reads it. */
type ApprovedIn<S> = {
  [N in keyof DataOf<S>]: DataOf<S>[N] extends { readonly moderated: true } ? N : never;
}[keyof DataOf<S>] &
  string;
/** What visitors send. */
type FormsOf<S> = {
  [N in keyof DataOf<S>]: DataOf<S>[N] extends { readonly made: "form" } ? N : never;
}[keyof DataOf<S>] &
  string;
type LanguageOption<S, N extends keyof DataOf<S>> = DefinitionOf<S>["languages"] extends readonly [
  string,
]
  ? []
  : Differs<DataOf<S>[N]> extends true
    ? [options: { language: DefinitionOf<S>["languages"][number] }]
    : [options?: { language?: DefinitionOf<S>["languages"][number] }];

/** What `site.system.accounts.add` takes. */
type PersonOf<S> = S extends {
  readonly system: { readonly accounts: { add(person: infer P): Promise<Account> } };
}
  ? P
  : never;

export interface TestSite<S extends AnySite> {
  /**
   * Someone on the website, whose browser keeps its cookies. With an email, they are signed in.
   * `headers` come with everything that they ask for, as in `{ headers: { "cf-ipcountry": "IN" } }`
   * for somebody in India.
   */
  visitor(
    person?: PersonOf<S>,
    options?: { headers?: { readonly [name: string]: string } },
  ): Promise<TestVisitor>;
  /**
   * Adds a person in Studio, as staff do. Without an email address they have no account and can't sign
   * in, but a record can belong to them, with their `id` as its `accountId`.
   */
  addPerson(
    person: Omit<PersonOf<S>, "email"> & { readonly email?: string },
  ): Promise<{ id: string }>;
  /** Changes an entry with this ID and publishes it, for example in another language. */
  publish<N extends WrittenByStaff<S>>(
    collection: N,
    changes: Partial<New<FieldsIn<DataOf<S>[N]>, true>>,
    options: { id: string; language?: DefinitionOf<S>["languages"][number] },
  ): Promise<{ id: string }>;
  /**
   * Publishes an entry as a member of staff would. That of a `single()` replaces the one before.
   * Write formatted text as a string with an empty line between paragraphs, or as a list of strings
   * and blocks: `["Rain is coming.", { type: "quote", words: "At last!" }]`.
   */
  publish<N extends WrittenByStaff<S>>(
    collection: N,
    values: New<FieldsIn<DataOf<S>[N]>, true>,
    ...options: LanguageOption<S, N>
  ): Promise<{ id: string }>;
  /** Approves a record in a collection with `moderated`, as staff do in Studio. */
  approve(collection: ApprovedIn<S>, id: string): Promise<void>;
  /**
   * Sends a form as a visitor would. If something is wrong with it, it throws a `Refusal` whose
   * `fields` say what the visitor sees.
   */
  submit<N extends FormsOf<S>>(form: N, values: New<Sent<FieldsIn<DataOf<S>[N]>>>): Promise<void>;
  /**
   * Sends a message to a webhook as the other service would, signed with the site's secret. It returns
   * when the handler has run. Pass the same `id` for a message that comes twice. If `once` of the
   * webhook names a field, the ID is the one in your `body`.
   */
  webhook(
    name: string,
    body: JsonObject,
    options?: { id?: string; headers?: { readonly [name: string]: string } },
  ): Promise<void>;
  /** Presses a button in Studio, and returns what it says. */
  press(
    collection: keyof DataOf<S> & string,
    action: string,
    recordId: string,
    input?: ValueObject,
  ): Promise<string | null>;
  /** The rows of a report, as staff see them. */
  report(name: string): Promise<readonly ValueObject[]>;
  /** What staff read in a tile, as a number or an amount. */
  tile(name: string): Promise<number | Money>;
  /** Everything the site sent, oldest first. */
  emails(): Promise<readonly { to: string; subject: string; text: string }[]>;
  /** What the services in `webhooks` of the definition got, oldest first. */
  sentTo(webhook: keyof DefinitionOf<S>["webhooks"] & string): readonly Json[];
  /** What staff do with the shop. */
  readonly shop: DefinitionOf<S> extends { readonly shop: object }
    ? TestShop<DefinitionOf<S>>
    : TurnedOff<Say<"shop">>;
  /**
   * What the buyer does on the payment page, at the `url` of a payment or where an action leads with
   * `go`. It returns when the handlers have run. With the `url`
   * of `site.shop.checkout` they first give an address in the first country of the shop, and take
   * the cheapest delivery.
   */
  pay(url: string, outcome?: "paid" | "declined" | "cancelled"): Promise<{ returnedTo: string }>;
  /** Gives all of a payment back, as `site.payments.refund(id)` does. */
  refund(paymentId: string): Promise<void>;
  /** The simulated bank refuses renewals from now on. */
  declineRenewals(): void;
  /** Moves the clock, and runs the jobs, renewals and publications that fall due on the way. */
  advance(time: Duration | Date): Promise<void>;
  stop(): Promise<void>;
}
export interface TestVisitor {
  /** `null` for someone who isn't signed in. */
  readonly accountId: string | null;
  /** Runs your server code as this visitor. */
  run<T>(code: () => T | PromiseLike<T>): Promise<T>;
  /** Opens a path of the site, or a whole address of it, such as that of a private file. */
  fetch(address: string, init?: RequestInit): Promise<Response>;
}

/** A year with a job every minute would take an hour. A daily job still runs on each day of it. */
const mostStops = 1000;

interface Fetcher {
  readonly fetch: (request: Request) => Promise<Response>;
}
/** What the plugin in vite.config.ts prepares for the tests of one file. */
interface Stage {
  /** The site's pages. */
  readonly handler: Fetcher;
  /** What `src/texts` holds. */
  readonly texts: FilesOfTexts;
  readonly serverFunctions: string;
  /** From TanStack Start. Only inside of it, `getRequestHeader` and the like find the request. */
  readonly createServerEntry: (entry: Fetcher) => Fetcher;
  /** What code inside of it wants to send along, such as a cookie. */
  readonly getResponseHeaders: () => Headers;
  readonly bindings: SiteBindings & {
    readonly WORKFLOWS: WorkflowsBinding;
    /** The Runtime at its own address. */
    readonly RUNTIME: Fetcher;
    /** The Runtime's bucket. */
    readonly FILES: { readonly put: (name: string, content: string) => Promise<object | null> };
    readonly SITE_ADDRESS: string;
  };
  /** What the Runtime and Cloudflare Workflows call. */
  site?: {
    readonly fetch: (request: Request, caller: SiteCaller) => Promise<Response>;
    readonly runWorkflow: (event: RunEvent, step: CloudflareStep) => Promise<void>;
  };
}

function findStage() {
  // SAFETY: Only the plugin's setup file uses this symbol.
  const stage = (globalThis as { [name: symbol]: Stage | undefined })[Symbol.for("pakshi/testing")];
  if (!stage)
    throw new Error("Run the tests with Vitest, and put pakshi() into plugins in vite.config.ts.");
  if (stage.site)
    throw new Error("A test file has one test site. Start another one in a file of its own.");
  return stage;
}

function findHandler<Handler extends { readonly name: string }>(
  handlers: readonly Handler[],
  name: string,
  what: string,
) {
  const found = handlers.find((handler) => handler.name === name);
  if (found) return found;
  const names = handlers.map((handler) => handler.name).join(", ") || "none";
  throw new Error(`There is no ${what}. The files in src/handlers make these: ${names}.`);
}

type SecretOf<S> = keyof (S extends { readonly secrets: infer Secrets } ? Secrets : never) & string;

interface TestOptions<S> {
  /** The time at which the site starts, or the day, from midnight where the business is. The default is the real time. */
  now?: Date | `${number}-${number}-${number}`;
  /** Values of `site.secrets`, for one that must have a form, such as an address. The others are `test-<NAME>`. */
  secrets?: { readonly [Name in SecretOf<S>]?: string };
}

/** Starts the real site with an empty database, simulated payments and an email inbox. */
export async function startTestSite<S extends AnySite>(
  site: S,
  { now: start, secrets: given = {} }: TestOptions<S> = {},
): Promise<TestSite<S>> {
  const stage = findStage();
  const { PAKSHI, RUNTIME, FILES, SITE_ADDRESS: address } = stage.bindings;
  const { definition, registry } = partsOfSite(site, stage.texts);
  const secrets = new Map([
    ...definition.secrets.map((name) => [name, `test-${name}`] as const),
    // SAFETY: `TestOptions` only takes texts, under the names of the site's secrets.
    ...Object.entries(given as { readonly [name: string]: string }),
  ]);
  const sent: Unsent[] = [];
  registry.tellUnsent = (one) => void sent.push(one);
  const runs = new WorkflowRuns(stage.bindings.WORKFLOWS);
  const hasWorkflows = definition.handlers.workflows.length > 0;
  const bindings = { ...stage.bindings, ...Object.fromEntries(secrets), WORKFLOWS: runs.binding };
  const worker = createSiteWorker({
    site,
    handler: stage.handler,
    texts: stage.texts,
    serverFunctions: stage.serverFunctions,
  });
  stage.site = {
    fetch: (request, caller) => worker.fetch(request, bindings, caller),
    runWorkflow: (event, step) =>
      runs.follow(event, () => worker.runWorkflow(event, runs.stepOf(event, step), bindings)),
  };
  const askRuntime = (request: Request) => PAKSHI.fetch(request);
  const runtime = connectToRuntime({
    send: (request) => RUNTIME.fetch(request),
    address: "http://127.0.0.1",
    leave: (file) => FILES.put(file, ""),
  });
  const { timeZone } = definition;
  if (start) {
    const begins = start instanceof Date ? start : startOf(timeZone, start);
    moveClock(begins.getTime() - Date.now());
    await runtime.use(definition, { now: begins });
  } else await runtime.use(definition);

  /** The bank has heard what a test told it. */
  let bank = Promise.resolve();

  /** Waits for everything that has something to do now: jobs, and what workflows do between sleeps. */
  async function settle() {
    do {
      await runs.rest();
      await runtime.settle();
    } while (runs.areBusy);
  }

  const caller = { extension: null, signInPath: signInPath(definition) };
  const surroundings = contextOf({
    work: beginWork(crypto.randomUUID(), false),
    site: { definition, ask: callerOf({ ...caller, actor: "visitor" }) },
    askRuntime,
    findSecret: (name) => secrets.get(name),
    workflows: runs.binding,
    onlyLooks: false,
    origin: address,
  });
  const run = async <T>(
    code: () => T | PromiseLike<T>,
    request: Request,
    visitor: Visitor | null,
  ) => {
    const reads = request.headers.get("Accept-Language") ?? "";
    const context = { ...surroundings, ...signInOf(request), visitor, reads, newCookies: [] };
    const work = async () =>
      runWithStartContext(
        {
          request,
          startOptions: {},
          contextAfterGlobalMiddlewares: {},
          handlerType: "serverFn",
          getRouter: () => {
            throw new Error("A test runs server code without a page.");
          },
        },
        () => runIn(context, code),
      );
    const { promise, resolve } = Promise.withResolvers<T>();
    const entry = stage.createServerEntry({
      async fetch() {
        resolve(work());
        await Promise.allSettled([promise]);
        return new Response(null, { headers: stage.getResponseHeaders() });
      },
    });
    const answer = leaveCookies(context, await entry.fetch(request));
    const result = await promise;
    await settle();
    return { result, answer };
  };
  const actor = "business";
  const scope = {
    extension: null,
    actor,
    definition,
    ask: callerOf({ ...caller, actor }),
  } as const;
  const accounts = accountsSystem(scope);

  const staff = createStaffClient({ send: runtime.askAsStaff });
  // From now on there is somebody who gets the emails to "staff".
  await staff.call("staff.me", {});
  const [firstLanguage] = definition.languages;

  /** Saves these values in wire form as staff do, and publishes the entry. */
  const putOnline: PutOnline = async (entry, language, values, before, files = []) => {
    const draft = { ...entry, language, values, seo: null, revision: before };
    const { revision } = await staff.call("content.save_draft", draft, { files });
    await staff.call("content.publish", { ...entry, languages: [language], revision });
    await settle();
  };

  async function publish(
    collection: string,
    values: ValueObject,
    { language = firstLanguage, id: given }: { language?: string; id?: string } = {},
  ) {
    const { made, fields } = collectionOf(scope, collection);
    const files: File[] = [];
    const existing = made === "single" ? collection : given;
    const id = existing ?? crypto.randomUUID();
    const entry = { collection, id };
    const known = existing === undefined ? null : await staff.call("content.open", entry);
    const place = { name: collection, files };
    const encoded = encodeFields(fields, formatTexts(fields, values), place);
    await putOnline(entry, language, encoded, known?.state?.revision ?? null, files);
    return { id };
  }

  return {
    // SAFETY: The type offers it only if the definition has a shop.
    shop: shopAsStaff({ definition, publish, putOnline, staff, settle }) as never,
    // SAFETY: Its two forms in `TestSite` say which values fit a collection, and the Runtime checks them.
    publish: publish as TestSite<S>["publish"],
    async approve(collection, id) {
      await staff.call("records.approve", { collection, id });
      await settle();
    },
    async submit(form, values) {
      const request = new Request(new URL(`/pakshi/forms/${form}`, address), {
        method: "POST",
        // SAFETY: `New` describes these values.
        body: fillInForm(values as ValueObject, timeZone),
        headers: { Accept: "application/json" },
      });
      // SAFETY: Only the Runtime answers here, always in this form.
      const answer = (await (await PAKSHI.fetch(request)).json()) as FormAnswer;
      await settle();
      if ("sent" in answer) return;
      throw new RefusalError({
        code: "invalid",
        message: answer.message,
        collection: form,
        problems: Object.entries(answer.errors).map(([name, what]) => problemWith(name, what)),
      });
    },
    async webhook(name, body, { id = crypto.randomUUID(), headers = {} } = {}) {
      const found = registry.webhooks.get(name);
      if (!found) throw new Error(`There is no webhook "${name}" in src/handlers.`);
      const { as, secret } = found.signedWith;
      const [first = ""] = [secret].flat();
      const text = JSON.stringify(as === "stripe" ? { id, ...body } : body);
      const signed = await sign(as, secrets.get(first) ?? "", { id, text }, now());
      const named = found.once && "header" in found.once ? { [found.once.header]: id } : {};
      const request = new Request(new URL(addressOfWebhook(name), address), {
        method: "POST",
        body: text,
        headers: { "Content-Type": "application/json", ...named, ...headers, ...signed },
      });
      const answer = await worker.fetch(request, bindings);
      if (!answer.ok) throw new Error(`The webhook "${name}" refused it: ${await answer.text()}`);
      await settle();
    },
    async press(collection, action, id, input = {}) {
      const { made } = collectionOf(scope, collection);
      const actions = definition.handlers.actions.filter((one) => one.collection === collection);
      const { input: fields } = findHandler(actions, action, `button "${action}" on ${collection}`);
      const files: File[] = [];
      const encoded = encodeFields(fields, input, { name: action, files });
      const isContent = made === "content" || made === "single";
      const { message } = await staff.call(
        isContent ? "content.run_action" : "records.run_action",
        { collection, id, action, language: firstLanguage, input: encoded },
        { files },
      );
      await settle();
      return message;
    },
    async report(name) {
      findHandler(definition.handlers.reports, name, `report "${name}"`);
      const { rows } = await staff.call("reports.run", { name });
      // SAFETY: A row holds one value for each column.
      return rows.map((row) => decode(row) as ValueObject);
    },
    async tile(name) {
      findHandler(definition.handlers.tiles ?? [], name, `tile "${name}"`);
      const { value } = await staff.call("tiles.run", { name });
      // SAFETY: It is a number or an amount, and an owner sees both.
      return decode(value) as number | Money;
    },
    async addPerson(person) {
      const { values, files } = encodeAccount(definition, person);
      const { id } = await staff.call(
        "accounts.create",
        { person: values, invite: false },
        { files },
      );
      return { id };
    },
    async visitor(person, { headers = {} } = {}) {
      const account =
        person && (await run(() => accounts.add(person), new Request(address), null)).result;
      const origin = new URL(address);
      const { cookie = "", ...others } = Object.fromEntries(new Headers(headers));
      const cookies = cookiesOf(
        [
          cookie,
          `${visitorCookieName("guest", origin)}=${crypto.randomUUID()}`,
          ...(account
            ? [`${visitorCookieName("session", origin)}=${await runtime.signIn(account.id)}`]
            : []),
        ].join("; "),
      );
      const request = (path: string, init?: RequestInit) => {
        // As Cloudflare hands over a visitor's request. A browser follows a redirect itself.
        const made = new Request(new URL(path, address), { redirect: "manual", ...init });
        for (const [name, value] of Object.entries(others))
          if (!made.headers.has(name)) made.headers.set(name, value);
        // What a test gives this one request comes first, and so it wins.
        const more = made.headers.get("Cookie");
        made.headers.set("Cookie", [...(more === null ? [] : [more]), cookies.all()].join("; "));
        return made;
      };
      return {
        accountId: account?.id ?? null,
        async run(code) {
          const page = request("/");
          const { result, answer } = await run(code, page, visitorOf(page));
          cookies.take(answer);
          return result;
        },
        async fetch(path, init) {
          const answer = await worker.fetch(request(path, init), bindings);
          cookies.take(answer);
          return answer;
        },
      };
    },
    emails: runtime.emails,
    sentTo: (webhook) => sent.flatMap(({ to, body }) => (to === webhook ? [body] : [])),
    async pay(url, outcome = "paid") {
      await bank;
      const answer = await runtime.pay(new URL(url, address).href, outcome);
      await settle();
      return answer;
    },
    async refund(paymentId) {
      await runtime.refund(paymentId);
      await settle();
    },
    declineRenewals() {
      bank = runtime.declineRenewals();
    },
    async advance(time) {
      await bank;
      await settle();
      let reached = now().getTime();
      const end = time instanceof Date ? time.getTime() : reached + millisecondsOf(time);
      if (!(end >= reached))
        throw new Error(
          `The clock only goes forwards. It shows ${new Date(reached).toISOString()}, and can't go to ${Number.isNaN(end) ? "a date that isn't one" : new Date(end).toISOString()}.`,
        );
      const shortest = (end - reached) / mostStops;
      let due = await runtime.nextTime();
      // One stop at a time, because the site's own clock has to move along.
      while (reached < end) {
        const next = Math.min(due, runs.nextTime);
        reached = Math.min(end, Math.max(next, Math.ceil(reached + shortest)));
        moveClock(reached - Date.now());
        due = await runtime.stepTo(new Date(reached));
        // The Runtime has done all that it can. What a workflow does comes on top.
        if (!hasWorkflows) continue;
        await settle();
        due = await runtime.nextTime();
      }
    },
    // Vitest stops everything with the Worker in which the file runs.
    stop: async () => {},
  };
}
