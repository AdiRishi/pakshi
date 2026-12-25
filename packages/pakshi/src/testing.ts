import { runtimeWorker, startLocalRuntime } from "@pakshi/cli/local";
import { runWithStartContext } from "@tanstack/start-storage-context";

import { partsOfSite, type AnySite } from "./define-site.ts";
import { runIn } from "./runtime/context.ts";
import { visitorOf } from "./runtime/cookies.ts";
import { moveClock } from "./time.ts";
import { createSiteWorker } from "./worker.ts";

export interface TestSite {
  /** Someone on the website. */
  visitor(): Promise<TestVisitor>;
  /** Everything the site sent, oldest first. */
  emails(): Promise<readonly { to: string; subject: string; text: string }[]>;
  /** Moves the clock, and runs the jobs, renewals and publications that fall due on the way. */
  advance(time: `${number} ${"minutes" | "hours" | "days"}` | Date): Promise<void>;
  stop(): Promise<void>;
}
export interface TestVisitor {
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
export async function startTestSite(site: AnySite): Promise<TestSite> {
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

  return {
    async visitor() {
      const cookies = `__Host-pakshi-guest=${crypto.randomUUID()}`;
      const request = (path: string, init?: RequestInit) => {
        const made = new Request(new URL(path, address), init);
        made.headers.set("Cookie", cookies);
        return made;
      };
      return {
        async run(code) {
          const page = request("/");
          const context = {
            askRuntime: runtime.ask,
            findSecret: (name: string) => secrets[name],
            origin: address,
            page: "/",
            visitor: visitorOf(page),
            questions: {},
            guestIsUsed: false,
            run: null,
          };
          const result = await runWithStartContext(
            {
              request: page,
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
        },
        fetch: (path, init) => worker.fetch(request(path, init), bindings),
      };
    },
    emails: runtime.emails,
    async advance(time) {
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
