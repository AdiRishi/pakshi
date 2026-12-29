import { addedProtocol } from "@repo/definition/hosting";
import type { Json } from "@repo/definition/wire";
import * as Clock from "effect/Clock";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as FetchHttpClient from "effect/http/FetchHttpClient";
import * as HttpClient from "effect/http/HttpClient";
import { HttpClientError, TransportError } from "effect/http/HttpClientError";
import * as HttpRouter from "effect/http/HttpRouter";
import * as Layer from "effect/Layer";
import * as Scheduler from "effect/Scheduler";
import * as Schema from "effect/Schema";
import * as Scope from "effect/Scope";
import type { Statement } from "effect/sql/Statement";

import { decodeInput } from "../calls/input.ts";
import { Database, InTransaction } from "../database/database.ts";
import { ModuleInput } from "../operations/run.ts";
import { Refusal } from "../refusal.ts";
import type { InstallableModule } from "./definition.ts";
import { faultInNames } from "./names.ts";
import {
  type Added,
  type AddedHost,
  type AddedModule,
  type Now,
  type PlainAnswer,
  type PlainCall,
  type PlainStatement,
} from "./protocol.ts";
import { fromNow, runNow } from "./run-now.ts";
import { Call, type GivenServices, Jobs, Modules, Site } from "./services.ts";

/** The call as the Runtime described it, for the services below. */
class Plain extends Context.Service<Plain, PlainCall>()("@repo/module/Plain") {}

const encodeRefusal = Schema.encodeSync(Refusal);
const decodeRefusal = Schema.decodeSync(Refusal);

const valueOf = (answer: PlainAnswer) => {
  if ("ok" in answer) return Effect.succeed(answer.ok);
  if ("refused" in answer) return Effect.fail(decodeRefusal(answer.refused));
  return Effect.die(
    new Error("This operation waits, so nobody can ask for it in a transaction. Ask before it."),
  );
};
const answerOf = <R>(work: Effect.Effect<Json, Refusal, R>) =>
  work.pipe(
    Effect.map((ok): PlainAnswer => ({ ok })),
    Effect.catch((refusal) => Effect.succeed<PlainAnswer>({ refused: encodeRefusal(refusal) })),
  );

const previewHttp = Layer.succeed(
  HttpClient.HttpClient,
  HttpClient.make((request) =>
    Effect.fail(
      new HttpClientError({
        reason: new TransportError({
          request,
          description:
            "Installed modules cannot send HTTP requests through Pakshi in a hosted preview.",
        }),
      }),
    ),
  ),
);

/** The engine's services, as far as such a module gets them, on top of what the Runtime gives. */
const servicesOf = ({ storage, address }: AddedHost, http: typeof FetchHttpClient.layer) => {
  const onDatabase = Layer.effectContext(
    Effect.gen(function* () {
      const { sql } = yield* Database;
      const statement = ([text, values]: PlainStatement): Statement<object> =>
        sql.unsafe(text, values);
      // `Call` always comes together with `Plain`, and authors only see `Call` in the types.
      const plain = Effect.map(Effect.context<never>(), (all) => Context.getUnsafe(all, Plain));
      const save: Jobs["Service"]["save"] = Effect.fnUntraced(function* (
        job,
        payload,
        { key, at } = {},
      ) {
        const { saveJob } = yield* plain;
        const value = yield* Effect.orDie(
          Schema.encodeEffect(Schema.toCodecJson(job.payloadSchema))(payload),
        );
        return statement(
          saveJob(job._tag, value, {
            ...(key !== undefined && { key }),
            ...(at && { at: at.getTime() }),
          }),
        );
      });
      const jobs = Jobs.of({
        save,
        send: Effect.fnUntraced(function* (job, payload) {
          yield* yield* save(job, payload);
        }),
      });
      const modules = Modules.of({
        ask: Effect.fnUntraced(function* (name, input, schemas) {
          const { ask } = yield* plain;
          const isInside = yield* InTransaction;
          return yield* new ModuleInput(input, schemas).viaJson((sent) =>
            Effect.flatMap(
              fromNow(() => ask(name, sent, { isInside })),
              valueOf,
            ),
          );
        }),
      });
      return Context.make(Jobs, jobs).pipe(Context.add(Modules, modules));
    }),
  );
  return Layer.mergeAll(
    onDatabase.pipe(Layer.provideMerge(Database.layer(storage))),
    Layer.succeed(Site, { address }),
    http,
    Layer.succeed(Scheduler.Scheduler, new Scheduler.MixedScheduler("sync")),
  );
};

/** The services of one call, at the time that the Runtime has. */
const contextOf = (call: PlainCall, clock: Clock.Clock) => {
  const nanos = () => BigInt(call.now()) * 1_000_000n;
  return Context.make(Plain, call).pipe(
    Context.add(Call, {
      ...call,
      extension: null,
    }),
    Context.add(InTransaction, call.isInside),
    Context.add(Clock.Clock, {
      currentTimeMillisUnsafe: call.now,
      currentTimeMillis: Effect.sync(call.now),
      currentTimeNanosUnsafe: nanos,
      currentTimeNanos: Effect.sync(nanos),
      monotonicTimeNanosUnsafe: () => clock.monotonicTimeNanosUnsafe(),
      monotonicTimeNanos: clock.monotonicTimeNanos,
      sleep: (duration) => clock.sleep(duration),
    }),
  );
};

const namesOf = (all: readonly { readonly name: string }[]) => all.map(({ name }) => name);

/**
 * The author reads it when their site is built, and about a schedule when it is deployed, because
 * those depend on the site. The Runtime looks at the other names again.
 */
function checkNames(id: string, kind: string, names: readonly string[]) {
  const fault = faultInNames(id, kind, names);
  if (fault !== null) throw new Error(fault);
}

const describe = (module: InstallableModule<GivenServices>): AddedModule => {
  const {
    id,
    migrations,
    operations = [],
    work = [],
    answers = [],
    pages,
    waits,
    attention,
  } = module;
  checkNames(id, "operation", namesOf(operations));
  checkNames(id, "job", namesOf(work));
  const byHook = new Map<string, (typeof answers)[number]>();
  for (const answer of answers) {
    if (byHook.has(answer.hook))
      throw new Error(
        `The module ${id} answers "${answer.hook}" more than once. Combine the handlers in one answerTo call.`,
      );
    byHook.set(answer.hook, answer);
  }
  const byName = <One extends { readonly name: string }>(all: readonly One[], name: string) => {
    const found = all.find((one) => one.name === name);
    if (!found) throw new Error(`${id} has no ${name}.`);
    return found;
  };
  const start =
    (http: typeof FetchHttpClient.layer): AddedModule["start"] =>
    (host) => {
      const services = Effect.runSync(
        Layer.buildWithScope(servicesOf(host, http), Scope.makeUnsafe()),
      );
      const clock = Effect.runSync(Clock.Clock);
      const during = <A, Waited>(
        call: PlainCall,
        doing: Effect.Effect<A, never, GivenServices | Call>,
        waited: () => Waited,
      ): Now<A | Waited> =>
        runNow(Context.merge(services, contextOf(call, clock)))(doing, {
          isInside: call.isInside,
          waited,
        });
      const answering = (
        call: PlainCall,
        doing: Effect.Effect<Json, Refusal, GivenServices | Call>,
      ) => during(call, answerOf(doing), (): PlainAnswer => ({ waited: true }));
      const web =
        pages &&
        HttpRouter.toWebHandler(pages.pipe(Layer.provideMerge(Layer.succeedContext(services))), {
          disableLogger: true,
        });
      return {
        answer: (name, input, call) => answering(call, byName(operations, name).run(input)),
        runJob: (name, payload, call) => answering(call, byName(work, name).run(payload)),
        join: (hook, input, call) => {
          const found = byHook.get(hook);
          if (!found) throw new Error(`${id} doesn't answer ${hook}.`);
          return answering(call, found.runAsJson(input));
        },
        waits: (call) => during(call, Effect.orDie(waits ?? Effect.succeed([])), () => []),
        attention: (call) => during(call, Effect.orDie(attention ?? Effect.succeed([])), () => []),
        show: async (request, call) =>
          web
            ? web.handler(request, contextOf(call, clock))
            : new Response("Not found", { status: 404 }),
      };
    };
  return {
    id,
    migrations,
    operations: operations.map(({ name, about, schemas }) => {
      if (!about.who.staff || about.reads) return { ...about, name };
      const decode = decodeInput(Schema.toCodecJson(schemas.input));
      return {
        ...about,
        name,
        checkInput: (input: Json) =>
          Effect.runPromise(
            Effect.match(decode(input), { onFailure: encodeRefusal, onSuccess: () => null }),
          ),
      };
    }),
    jobs: work.map(({ name, payloadVersion }) => ({ name, payloadVersion })),
    hooks: answers.map(({ hook, after }) => ({ hook, after })),
    backup: module.backup ?? null,
    has: {
      pages: pages !== undefined,
      waits: waits !== undefined,
      attention: attention !== undefined,
    },
    explainJob: module.explainJob ?? null,
    schedules: (site) => {
      const all = module.schedules?.(site) ?? [];
      checkNames(id, "schedule", namesOf(all));
      return all;
    },
    start: start(FetchHttpClient.layer),
    startInPreview: start(previewHttp),
  };
};

/**
 * Joins the modules that a site added, for the Runtime. The build of the site writes a file that
 * calls it. It doesn't compile for a module that needs something which such a module doesn't get.
 */
export const connect = (modules: readonly InstallableModule<GivenServices>[]): Added => ({
  protocol: addedProtocol,
  modules: modules.map(describe),
});
