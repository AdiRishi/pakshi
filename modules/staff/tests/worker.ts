import type { SiteDefinition } from "@repo/definition";
import { emailLayer, emailModule, simulatedDelivery } from "@repo/email/runtime";
import { Call, Database, Jobs, Limits } from "@repo/runtime";
import { deliver, dispatcherOf } from "@repo/runtime/host";
import { WorkerEntrypoint, env } from "cloudflare:workers";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as HttpRouter from "effect/http/HttpRouter";
import * as Layer from "effect/Layer";
import * as Redacted from "effect/Redacted";
import * as Scope from "effect/Scope";

import {
  answerSignIn,
  answerStaff,
  staffAddresses,
  staffLayer,
  staffModule,
} from "../src/runtime/index.ts";
import { shopLayer, shopModule } from "./shop.ts";

declare global {
  namespace Cloudflare {
    interface Env {
      DB: D1Database;
    }
    interface GlobalProps {
      readonly mainModule: typeof import("./worker.ts");
    }
  }
}

const site: SiteDefinition = {
  format: 1,
  name: "Rare birds",
  timeZone: "Europe/London",
  languages: ["en"],
  collections: {},
  pages: {},
  secrets: [],
  handlers: { events: [], jobs: [], actions: [], reports: [], workflows: [] },
};
/** One Runtime for two sites, so that a test can choose whether the site sends emails. */
export const origin = "https://studio.example";
export const originWithoutEmail = "https://no-email.example";

const callFor = (sendsEmail: boolean, after: Call["Service"]["after"]) =>
  Call.of({
    release: {
      number: 1,
      definition: sendsEmail ? { ...site, email: { from: "hello@birds.example" } } : site,
    },
    extension: null,
    files: [],
    visitor: null,
    staff: null,
    run: null,
    rememberGuest: () => undefined,
    after,
  });

const jobs = dispatcherOf([emailModule.jobs!]);
/** Delivers at once what a queue would bring a moment later. */
const queue = Jobs.layer({
  sendBatch: async (messages) => {
    for (const { body } of messages)
      await Effect.runPromiseWith(context)(
        deliver({ message: body, attempts: 1, dead: false }, jobs.run).pipe(
          Effect.provideService(
            Call,
            callFor(true, () => undefined),
          ),
        ),
      );
  },
});

const secret = Redacted.make("a secret that the site and Pakshi share");
const services = Layer.mergeAll(shopLayer, staffLayer({ db: env.DB, secret })).pipe(
  Layer.provideMerge(emailLayer),
  Layer.provideMerge(
    Layer.mergeAll(simulatedDelivery, staffAddresses, queue, Limits.layer(secret)),
  ),
  Layer.provideMerge(Database.layer(env.DB)),
);
export const context = Effect.runSync(Layer.buildWithScope(services, Scope.makeUnsafe()));

const web = HttpRouter.toWebHandler(
  Layer.mergeAll(
    HttpRouter.add("POST", "/staff/sign-in", answerSignIn),
    HttpRouter.add("POST", "/staff/call", answerStaff([staffModule.staff!, shopModule.staff!])),
  ).pipe(Layer.provideMerge(Layer.succeedContext(context))),
  { disableLogger: true },
);

export default class Runtime extends WorkerEntrypoint {
  override async fetch(request: Request) {
    const later: Effect.Effect<void>[] = [];
    const call = callFor(new URL(request.url).origin === origin, (work) => void later.push(work));
    const response = await web.handler(request, Context.make(Call, call));
    // A deployed Worker does this after the answer. Here a test can look at the result at once.
    while (later.length) await Effect.runPromise(later.shift()!);
    return response;
  }
}
