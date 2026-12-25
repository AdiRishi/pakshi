import { visitorCookieName } from "@repo/definition";
import { connectToRuntime } from "@repo/local/runtime-client";
import { createStaffClient } from "@repo/staff-client";
import { runWithStartContext } from "@tanstack/start-storage-context";

import { decode } from "./data/decode.ts";
import { encodeFields } from "./data/encode.ts";
import type { New } from "./data/field-values.ts";
import type { Fields } from "./data/fields.ts";
import type { ValueObject } from "./data/value.ts";
import { partsOfSite, type AnySite } from "./define-site.ts";
import { accountsClient, signInPath, type Account } from "./features/accounts.ts";
import { callerOf } from "./runtime/calls.ts";
import type { CloudflareStep, RunEvent, WorkflowsBinding } from "./runtime/cloudflare-workflows.ts";
import { runIn, type Visitor } from "./runtime/context.ts";
import { visitorOf } from "./runtime/cookies.ts";
import type { Site } from "./site.ts";
import { WorkflowRuns } from "./testing/workflow-runs.ts";
import { moveClock, now } from "./time.ts";
import { createSiteWorker, type SiteBindings } from "./worker.ts";

type DefinitionOf<S> = S extends Site<infer D> ? D : never;
type DataOf<S> = DefinitionOf<S>["data"];
type FieldsIn<C> = C extends { readonly fields: infer F extends Fields } ? F : never;
/** What staff write: content and singles. */
type WrittenByStaff<S> = {
  [N in keyof DataOf<S>]: DataOf<S>[N] extends { readonly made: "content" | "single" } ? N : never;
}[keyof DataOf<S>] &
  string;
type LanguageOption<S> = DefinitionOf<S>["languages"] extends readonly [string]
  ? []
  : [options: { language: DefinitionOf<S>["languages"][number] }];

/** What `site.accounts.add` takes. */
type PersonOf<S> = S extends { readonly accounts: { add(person: infer P): Promise<Account> } }
  ? P
  : never;

export interface TestSite<S extends AnySite> {
  /**
   * Someone on the website. With an email, they are signed in. `headers` come with everything that
   * they ask for, as in `{ headers: { "cf-ipcountry": "IN" } }` for somebody in India.
   */
  visitor(
    person?: PersonOf<S>,
    options?: { headers?: { readonly [name: string]: string } },
  ): Promise<TestVisitor>;
  /** Publishes an entry as a member of staff would. That of a `single()` replaces the one before. */
  publish<N extends WrittenByStaff<S>>(
    collection: N,
    values: New<FieldsIn<DataOf<S>[N]>>,
    ...options: LanguageOption<S>
  ): Promise<{ id: string }>;
  /** Presses a button in Studio, and returns what it says. */
  press(
    collection: keyof DataOf<S> & string,
    action: string,
    recordId: string,
    input?: ValueObject,
  ): Promise<string | null>;
  /** The rows of a report, as staff see them. */
  report(name: string): Promise<readonly ValueObject[]>;
  /** Everything the site sent, oldest first. */
  emails(): Promise<readonly { to: string; subject: string; text: string }[]>;
  /** What the buyer does on the payment page. It returns when the handlers have run. */
  pay(url: string, outcome?: "paid" | "declined" | "cancelled"): Promise<{ returnedTo: string }>;
  /** Gives all of a payment back, as `site.payments.refund(id)` does. */
  refund(paymentId: string): Promise<void>;
  /** The simulated bank refuses renewals from now on. */
  declineRenewals(): void;
  /** Moves the clock, and runs the jobs, renewals and publications that fall due on the way. */
  advance(time: `${number} ${"minutes" | "hours" | "days"}` | Date): Promise<void>;
  stop(): Promise<void>;
}
export interface TestVisitor {
  /** `null` for someone who isn't signed in. */
  readonly accountId: string | null;
  /** Runs your server code as this visitor. */
  run<T>(code: () => Promise<T>): Promise<T>;
  fetch(path: `/${string}`, init?: RequestInit): Promise<Response>;
}

/** A year with a job every minute would take an hour. A daily job still runs on each day of it. */
const mostStops = 1000;
const milliseconds = { minutes: 60_000, hours: 3_600_000, days: 86_400_000 };

interface Fetcher {
  readonly fetch: (request: Request) => Promise<Response>;
}
interface Database<Statement> {
  prepare(sql: string): Statement;
  batch(statements: readonly Statement[]): Promise<object>;
}
/** What the plugin in vite.config.ts prepares for the tests of one file. */
interface Stage {
  /** The site's pages. */
  readonly handler: Fetcher;
  /** From TanStack Start. Only inside of it, `getRequestHeader` and the like find the request. */
  readonly createServerEntry: (entry: Fetcher) => Fetcher;
  readonly bindings: SiteBindings & {
    readonly WORKFLOWS: WorkflowsBinding;
    /** The Runtime at its own address. */
    readonly RUNTIME: Fetcher;
    readonly DB: Database<object>;
    readonly SITE_ADDRESS: string;
  };
  /** What the Runtime and Cloudflare Workflows call. */
  site?: Fetcher & {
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

/** Starts the real site with an empty database, simulated payments and an email inbox. */
export async function startTestSite<S extends AnySite>(site: S): Promise<TestSite<S>> {
  const stage = findStage();
  const { PAKSHI, RUNTIME, DB, SITE_ADDRESS: address } = stage.bindings;
  const { definition } = partsOfSite(site);
  const secrets = Object.fromEntries(definition.secrets.map((name) => [name, `test-${name}`]));
  const runs = new WorkflowRuns(stage.bindings.WORKFLOWS);
  const bindings = { ...stage.bindings, ...secrets, WORKFLOWS: runs.binding };
  const worker = createSiteWorker({ site, handler: stage.handler });
  stage.site = {
    fetch: (request) => worker.fetch(request, bindings),
    runWorkflow: (event, step) =>
      runs.follow(event, () => worker.runWorkflow(event, runs.stepOf(event, step), bindings)),
  };
  const askRuntime = (request: Request) => PAKSHI.fetch(request);
  const runtime = connectToRuntime({
    send: (request) => RUNTIME.fetch(request),
    address: "http://127.0.0.1",
    write: (statements) => DB.batch(statements.map((statement) => DB.prepare(statement))),
  });
  await runtime.use(definition);

  /** The bank has heard what a test told it. */
  let bank = Promise.resolve();

  /** Waits for everything that has something to do now: jobs, and what workflows do between sleeps. */
  async function settle() {
    do {
      await runs.rest();
      await runtime.settle();
    } while (runs.areBusy);
  }

  const run = async <T>(code: () => Promise<T>, request: Request, visitor: Visitor | null) => {
    const context = {
      askRuntime,
      findSecret: (name: string) => secrets[name],
      workflows: runs.binding,
      origin: address,
      page: "/",
      visitor,
      questions: {},
      guestIsUsed: false,
      hasNoScripts: false,
      run: null,
    };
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
        return new Response();
      },
    });
    await entry.fetch(request);
    const result = await promise;
    await settle();
    return result;
  };
  const accounts = accountsClient({
    extension: null,
    definition,
    ask: callerOf(null, signInPath(definition)),
  });

  const staff = createStaffClient({ send: runtime.askAsStaff });
  const [firstLanguage] = definition.languages;

  return {
    async publish(collection, values, ...options) {
      const { made, fields = {} } = definition.collections[collection] ?? {};
      const [{ language } = { language: firstLanguage }] = options;
      const files: File[] = [];
      const id = made === "single" ? collection : crypto.randomUUID();
      const entry = { collection, id };
      const known = made === "single" ? (await staff.call("content.open", entry)).state : null;
      // SAFETY: `New` describes these values, and their encoders take them as they are.
      const encoded = encodeFields(fields, values as ValueObject, { name: collection, files });
      const { revision } = await staff.call(
        "content.save_draft",
        { ...entry, language, values: encoded, seo: null, revision: known?.revision ?? null },
        files,
      );
      await staff.call("content.publish", { ...entry, languages: [language], revision });
      await settle();
      return { id };
    },
    async press(collection, action, id, input = {}) {
      const { made } = definition.collections[collection] ?? {};
      const { input: fields = {} } =
        definition.handlers.actions.find(
          (one) => one.collection === collection && one.name === action,
        ) ?? {};
      const files: File[] = [];
      const encoded = encodeFields(fields, input, { name: action, files });
      const isContent = made === "content" || made === "single";
      const { message } = await staff.call(
        isContent ? "content.run_action" : "records.run_action",
        { collection, id, action, language: firstLanguage, input: encoded },
        files,
      );
      await settle();
      return message;
    },
    async report(name) {
      const { rows } = await staff.call("reports.run", { name });
      // SAFETY: A row holds one value for each column.
      return rows.map((row) => decode(row) as ValueObject);
    },
    async visitor(person, { headers = {} } = {}) {
      const account = person && (await run(() => accounts.add(person), new Request(address), null));
      const origin = new URL(address);
      const cookies = [
        `${visitorCookieName("guest", origin)}=${crypto.randomUUID()}`,
        ...(account
          ? [`${visitorCookieName("session", origin)}=${await runtime.signIn(account.id)}`]
          : []),
      ].join("; ");
      const request = (path: string, init?: RequestInit) => {
        // As Cloudflare hands over a visitor's request. A browser follows a redirect itself.
        const made = new Request(new URL(path, address), { redirect: "manual", ...init });
        for (const [name, value] of Object.entries(headers))
          if (!made.headers.has(name)) made.headers.set(name, value);
        made.headers.set("Cookie", cookies);
        return made;
      };
      return {
        accountId: account?.id ?? null,
        run: (code) => {
          const page = request("/");
          return run(code, page, visitorOf(page));
        },
        fetch: (path, init) => worker.fetch(request(path, init), bindings),
      };
    },
    emails: runtime.emails,
    async pay(url, outcome = "paid") {
      await bank;
      const answer = await runtime.pay(url, outcome);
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
      const [amount = "0", unit = "days"] = time instanceof Date ? [] : time.split(" ");
      // SAFETY: The type of `time` only lets these units in.
      const distance = Number(amount) * milliseconds[unit as keyof typeof milliseconds];
      const end = time instanceof Date ? time.getTime() : reached + distance;
      const shortest = (end - reached) / mostStops;
      // One stop at a time, because the site's own clock has to move along.
      while (reached < end) {
        const next = Math.min(await runtime.nextTime(), runs.nextTime);
        reached = Math.min(end, Math.max(next, Math.ceil(reached + shortest)));
        moveClock(reached - Date.now());
        await runtime.advanceTo(new Date(reached));
        await settle();
      }
    },
    // Vitest stops everything with the Worker in which the file runs.
    stop: async () => {},
  };
}
