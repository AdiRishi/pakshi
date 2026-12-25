import { runtimeWorker, startLocalRuntime } from "@pakshi/cli/local";
import { visitorCookieName } from "@repo/definition";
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
import { runIn, type Visitor } from "./runtime/context.ts";
import { visitorOf } from "./runtime/cookies.ts";
import type { Site } from "./site.ts";
import { moveClock } from "./time.ts";
import { createSiteWorker } from "./worker.ts";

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
  /** Someone on the website. With an email, they are signed in. */
  visitor(person?: PersonOf<S>): Promise<TestVisitor>;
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

const address = "https://site.test";
const secret = "test";
const milliseconds = { minutes: 60_000, hours: 3_600_000, days: 86_400_000 };

interface Pages {
  readonly fetch: (request: Request) => Promise<Response>;
}

/** The plugin's setup file put them there. */
function findPages(): Pages {
  // SAFETY: Nothing else uses this symbol.
  const found = (globalThis as { [name: symbol]: { readonly handler: Pages } | undefined })[
    Symbol.for("pakshi/testing")
  ];
  if (!found)
    throw new Error("Run the tests with Vitest, and put pakshi() into plugins in vite.config.ts.");
  return found.handler;
}

/** Starts the real site with an empty database, simulated payments and an email inbox. */
export async function startTestSite<S extends AnySite>(site: S): Promise<TestSite<S>> {
  const worker = createSiteWorker({ site, handler: findPages() });
  const { definition } = partsOfSite(site);
  const secrets = Object.fromEntries(definition.secrets.map((name) => [name, `test-${name}`]));
  const runtime = await startLocalRuntime({
    worker: await runtimeWorker(),
    address,
    secret,
    site: (request) => worker.fetch(request, bindings),
  });
  const bindings = { ...secrets, PAKSHI: { fetch: runtime.ask }, PAKSHI_SECRET: secret };
  await runtime.use(definition);
  let ahead = 0;
  /** The bank has heard what a test told it. */
  let bank = Promise.resolve();

  const run = async <T>(code: () => Promise<T>, request: Request, visitor: Visitor | null) => {
    const context = {
      askRuntime: runtime.ask,
      findSecret: (name: string) => secrets[name],
      origin: address,
      page: "/",
      visitor,
      questions: {},
      guestIsUsed: false,
      run: null,
    };
    const result = await runWithStartContext(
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
    await runtime.settle();
    return result;
  };
  const accounts = accountsClient({
    extension: null,
    definition,
    ask: callerOf(null, signInPath(definition)),
  });

  const staff = createStaffClient(runtime.askAsStaff);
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
      await runtime.settle();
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
      await runtime.settle();
      return message;
    },
    async report(name) {
      const { rows } = await staff.call("reports.run", { name });
      // SAFETY: A row holds one value for each column.
      return rows.map((row) => decode(row) as ValueObject);
    },
    async visitor(person) {
      const account = person && (await run(() => accounts.add(person), new Request(address), null));
      const origin = new URL(address);
      const cookies = [
        `${visitorCookieName("guest", origin)}=${crypto.randomUUID()}`,
        ...(account
          ? [`${visitorCookieName("session", origin)}=${await runtime.signIn(account.id)}`]
          : []),
      ].join("; ");
      const request = (path: string, init?: RequestInit) => {
        const made = new Request(new URL(path, address), init);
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
      return runtime.pay(url, outcome);
    },
    refund: runtime.refund,
    declineRenewals() {
      bank = runtime.declineRenewals();
    },
    async advance(time) {
      await bank;
      const now = Date.now() + ahead;
      const [amount = "0", unit = "days"] = time instanceof Date ? [] : time.split(" ");
      // SAFETY: The type of `time` only lets these units in.
      const step = Number(amount) * milliseconds[unit as keyof typeof milliseconds];
      const to = time instanceof Date ? time.getTime() : now + step;
      ahead = to - Date.now();
      moveClock(ahead);
      await runtime.advanceTo(new Date(to));
    },
    stop: runtime.stop,
  };
}
