import { runtimeWorker, startLocalRuntime } from "@pakshi/cli/local";
import { visitorCookieName } from "@repo/definition";
import { runWithStartContext } from "@tanstack/start-storage-context";

import { partsOfSite, type AnySite } from "./define-site.ts";
import { accountsClient, signInPath, type Account } from "./features/accounts.ts";
import { callerOf } from "./runtime/calls.ts";
import { runIn, type Visitor } from "./runtime/context.ts";
import { visitorOf } from "./runtime/cookies.ts";
import { moveClock } from "./time.ts";
import { createSiteWorker } from "./worker.ts";

/** What `site.accounts.add` takes. */
type PersonOf<S> = S extends { readonly accounts: { add(person: infer P): Promise<Account> } }
  ? P
  : never;

export interface TestSite<S extends AnySite> {
  /** Someone on the website. With an email, they are signed in. */
  visitor(person?: PersonOf<S>): Promise<TestVisitor>;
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

  return {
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
