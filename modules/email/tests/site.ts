import type { Json, SiteDefinition } from "@repo/definition";
import { Call, Database, Jobs, Site } from "@repo/runtime";
import { AttentionItem } from "@repo/runtime/contract";
import {
  attentionLayer,
  attentionModule,
  deliver,
  dispatcherOf,
  jobMigrations,
  migrate,
  releaseMigrations,
  type JobMessage,
} from "@repo/runtime/host";
import { env } from "cloudflare:workers";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";

import { StaffAddresses, type StaffReader } from "../src/index.ts";
import {
  cloudflareDelivery,
  emailLayer,
  emailModule,
  simulatedEmailMigrations,
  simulatedDelivery,
  simulatedEmails,
  siteDelivery,
} from "../src/runtime/index.ts";

declare global {
  namespace Cloudflare {
    interface Env {
      DB: D1Database;
    }
  }
}

const definition: SiteDefinition = {
  format: 1,
  name: "Tom & Asha's school",
  timeZone: "Asia/Kolkata",
  languages: ["en"],
  collections: {},
  pages: {},
  email: { from: "hello@school.example" },
  secrets: [],
  handlers: { events: [], jobs: [], actions: [], reports: [], workflows: [] },
};

const editor = {
  id: "edda",
  name: "Edda",
  email: "edda@school.example",
  areas: ["records"],
  language: "en",
} as const;
const readItems = Schema.decodeUnknownSync(Schema.Array(AttentionItem));

interface Options {
  /** Stands for Cloudflare. Without it, and without `answer`, nothing leaves the site. */
  readonly binding?: SendEmail;
  /** Stands for the site, with a provider that it brings. */
  readonly answer?: (request: Request) => Promise<Response>;
  readonly staff?: readonly StaffReader[];
}

interface Asks {
  readonly to: string;
  readonly subject?: string;
  readonly text?: string;
  readonly replyTo?: string;
  readonly unsubscribe?: string;
  readonly once?: string;
}

/** Starts the module with a real database, and a queue that the test empties. */
export async function openSite({ binding, answer, staff = [] }: Options = {}) {
  const queue: JobMessage[] = [];
  const later: Effect.Effect<void>[] = [];
  const outside = answer
    ? siteDelivery.pipe(
        Layer.provide(
          Site.layer({ send: answer, secret: "secret", address: "https://site.example" }),
        ),
      )
    : binding
      ? cloudflareDelivery(binding)
      : simulatedDelivery;
  const app = Layer.merge(emailLayer, attentionLayer([emailModule])).pipe(
    Layer.provide([
      outside,
      Layer.succeed(StaffAddresses, {
        list: () => Effect.succeed(staff),
        find: (email) =>
          Effect.succeed(staff.find((one) => one.email === email) ?? { email, language: null }),
      }),
    ]),
    Layer.provideMerge(
      Jobs.layer({
        sendBatch: async (messages) => {
          queue.push(...messages.map(({ body }) => body));
        },
      }),
    ),
    Layer.provideMerge(Database.layer(env.DB)),
  );
  const context = await Effect.runPromise(Effect.scoped(Layer.build(app)));
  const during = <A, E>(
    effect: Effect.Effect<A, E, Call | Database>,
    { run = null, extension = null }: { run?: string | null; extension?: string | null } = {},
  ) =>
    Effect.runPromise(
      effect.pipe(
        Effect.provideService(Call, {
          release: { number: 1, definition },
          extension,
          files: [],
          visitor: null,
          staff: null,
          run,
          rememberGuest: () => undefined,
          after: (work) => void later.push(work),
        }),
        Effect.provide(context),
      ),
    );
  await during(
    migrate([
      { module: "releases", migrations: releaseMigrations },
      { module: "jobs", migrations: jobMigrations },
      { module: "email", migrations: [...emailModule.migrations, ...simulatedEmailMigrations] },
    ]),
  );
  const calls = dispatcherOf([emailModule.calls!]);
  const jobs = dispatcherOf([emailModule.jobs!]);
  const staffCalls = dispatcherOf([attentionModule.staff!]);
  const asEditor = (name: string, input: Json) =>
    during(
      staffCalls
        .run(name, input)
        .pipe(Effect.updateService(Call, (call) => ({ ...call, staff: editor }))),
    );
  const sendSaved = async () => {
    for (const work of later.splice(0)) await Effect.runPromise(work);
  };

  const deliverAll = async () => {
    for (const message of queue.splice(0))
      await during(deliver({ message, attempts: 1, dead: false }, jobs.run));
  };

  return {
    queue,
    /** `site.email.send`, from a visitor's request or from the event or job that `run` names. */
    send: async (
      { to, subject = "Hello", text = "See you soon.", ...more }: Asks,
      from: { run?: string; extension?: string } = {},
    ) => {
      const input = { to, subject, text, replyTo: null, unsubscribe: null, once: null, ...more };
      const answer = await during(calls.answer("email.send", input), from);
      await sendSaved();
      return answer;
    },
    /** What Studio's first page shows an editor. */
    problems: async () => readItems(await asEditor("attention.list", {})),
    /** The button "Try again" beside it. */
    runAgain: async (ids: readonly string[]) => {
      await asEditor("jobs.run_again", { ids });
      await sendSaved();
    },
    /** Runs one job. `false` means that the queue will bring it again. */
    deliver: (message: JobMessage, attempts = 1) =>
      during(deliver({ message, attempts, dead: false }, jobs.run)),
    deliverAll,
    /** Runs everything in the queue and returns what has been sent up to now. */
    emails: async () => {
      await deliverAll();
      return during(simulatedEmails(0));
    },
  };
}
