import { type SiteDefinition, siteFormat } from "@repo/definition";
import { job } from "@repo/module/contract";
import { dispatcherOf, migrate } from "@repo/module/host";
import { ask, Call, Database, doing, Jobs, Modules, type SiteStorage } from "@repo/module/runtime";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Redacted from "effect/Redacted";
import * as Schema from "effect/Schema";
import * as TestClock from "effect/testing/TestClock";
import { assert } from "vitest";

import { attention, jobs } from "../src/contract.ts";
import {
  attentionModule,
  jobsModule,
  releasesModule,
  runTaken,
  takeJobs,
  webhooksModule,
} from "../src/index.ts";
import { inObject } from "./site-object.ts";

export const school: SiteDefinition = {
  format: siteFormat,
  name: "Clay School",
  timeZone: "Asia/Kolkata",
  languages: ["en"],
  collections: {},
  pages: {},
  secrets: [],
  handlers: { events: [], jobs: [], actions: [], reports: [], workflows: [] },
};

const staff = Call.of({
  release: { number: 1, definition: school },
  extension: null,
  files: [],
  visitor: null,
  browser: null,
  pressedBy: null,
  actor: "staff",
  staff: {
    id: "ana",
    name: "Ana",
    email: "ana@example.com",
    language: "en",
    permissions: ["settings.edit"],
    hasAuthenticator: true,
    passedSecondStep: true,
  },
  run: null,
  onlyReads: false,
  rememberGuest: () => undefined,
  after: () => undefined,
});

const services = Layer.mergeAll(
  Jobs.layer({ secret: Redacted.make("school"), begin: null }),
  Modules.layer([attentionModule([])], { areAll: false }),
  Layer.succeed(Call, staff),
  TestClock.layer(),
);

type Scenario = () => Effect.gen.Return<void, Error, Database | Jobs | Call | Modules>;

export const withQueue = (test: Scenario) => () => inObject((storage) => runQueue(storage, test));

export const runQueue = (storage: SiteStorage, test: Scenario) =>
  Effect.runPromise(
    Effect.gen(function* () {
      yield* migrate([releasesModule, jobsModule, webhooksModule], school);
      yield* Effect.gen(test);
    }).pipe(Effect.provide(services.pipe(Layer.provideMerge(Database.layer(storage))))),
  );

const room = { places: 10, left: Infinity };
export const take = takeJobs({
  secret: room,
  pakshi: room,
  site: room,
  both: room,
  services: { places: 2, left: Infinity },
});

export const takeOne = Effect.gen(function* () {
  const batch = yield* take;
  assert.lengthOf(batch, 1, "Expected one due job");
  const [one] = batch;
  assert.isDefined(one);
  return one;
});

export const confirm = job("classes.confirm", { student: Schema.String });
export const notify = Effect.fnUntraced(function* (student: string, key?: string) {
  const jobs = yield* Jobs;
  yield* yield* jobs.save(confirm, { student }, key === undefined ? {} : { key });
});

export function inbox() {
  const received: string[] = [];
  const message = doing(confirm, ({ student }) => Effect.sync(() => void received.push(student)));
  const { run: send } = dispatcherOf([], [message]);
  const deliver = Effect.gen(function* () {
    for (const job of yield* take) {
      assert.strictEqual(job.name, confirm._tag);
      yield* runTaken(job, send);
    }
  });
  return { received, deliver, send };
}

export const problems = ask(attention, "list", {});
export const retry = Effect.gen(function* () {
  const [problem] = yield* problems;
  assert.isDefined(problem?.failedJobs, "Staff need a failed job to retry");
  assert.isTrue(problem.failedJobs.canRunAgain);
  yield* ask(jobs, "run_again", { ids: problem.failedJobs.ids });
});
