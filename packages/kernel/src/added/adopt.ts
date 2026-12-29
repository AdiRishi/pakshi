import { isModulePermission } from "@repo/definition";
import { addedProtocol } from "@repo/definition/hosting";
import { PermissionSchema, SaidSchema } from "@repo/definition/schema";
import type { Json } from "@repo/definition/wire";
import {
  type Added,
  type AddedHost,
  type AddedModule,
  AttentionItem,
  faultInNames,
  fromNow,
  InTransaction,
  type Now,
  type PlainAnswer,
  type PlainCall,
  runNow,
  type StartedModule,
  WaitingItem,
} from "@repo/module/host";
import {
  Call,
  type Database,
  type ExplainJob,
  Jobs,
  log,
  type Module,
  ModuleFailed,
  Modules,
  type Pages,
  Refusal,
  writeLineNow,
} from "@repo/module/runtime";
import * as Cause from "effect/Cause";
import * as Clock from "effect/Clock";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as HttpRouter from "effect/http/HttpRouter";
import * as HttpServerRequest from "effect/http/HttpServerRequest";
import * as HttpServerResponse from "effect/http/HttpServerResponse";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import type { Statement } from "effect/sql/Statement";

import { forStaff } from "../texts/staff/index.ts";

/** The modules that this site added, once they have the site's database. */
export class AddedModules extends Context.Service<
  AddedModules,
  { readonly get: (id: string) => StartedModule; readonly fault: Refusal | null }
>()("@repo/kernel/AddedModules") {
  static readonly layer = (
    { modules }: Added,
    { preview, ...host }: AddedHost & { readonly preview?: boolean },
  ) =>
    Layer.sync(AddedModules, () => {
      const started = new Map<string, StartedModule>();
      let fault: Refusal | null = null;
      for (const module of modules) {
        const start = preview ? module.startInPreview : module.start;
        if (!start) {
          fault = new Refusal({
            code: "invalid",
            message: `The module ${module.id} was built without support for hosted previews.`,
            fix: "Update @pakshi/module, rebuild the site and have the host approve the new build.",
          });
          break;
        }
        started.set(module.id, start(host));
      }
      return {
        fault,
        get: (id) => {
          const one = started.get(id);
          if (!one) throw new Error(`This site has no module ${id}.`);
          return one;
        },
      };
    });
}
/** Where the pages of a module are that a site added, each under its ID. */
const addedPagesPath = "/pakshi/modules";

type Services = AddedModules | Database | Jobs | Modules;

const encodeRefusal = Schema.encodeSync(Refusal);
const decodeRefusal = Schema.decodeSync(Refusal);
const plain = (statement: Statement<object>) => statement.compile();

/** Describes the caller to the other side, with what it can ask for in this moment. */
const describeCall = Effect.gen(function* () {
  const { after: _, extension: __, ...call } = yield* Call;
  const services = yield* Effect.context<Call | Database | Jobs | Modules>();
  const clock = yield* Clock.Clock;
  const now = <A>(work: Effect.Effect<A, never, Call | Database | Jobs | Modules>) =>
    Effect.runSyncWith(services)(work);
  return {
    ...call,
    now: () => clock.currentTimeMillisUnsafe(),
    isInside: yield* InTransaction,
    ask: (name, input, { isInside }) =>
      runNow(Context.add(services, InTransaction, isInside))(
        Modules.use(({ askAsJson }) => askAsJson(name, input)).pipe(
          Effect.map((ok): PlainAnswer => ({ ok })),
          Effect.catch((refusal) =>
            Effect.succeed<PlainAnswer>({ refused: encodeRefusal(refusal) }),
          ),
        ),
        { isInside, waited: (): PlainAnswer => ({ waited: true }) },
      ),
    saveJob: (name, payload, { key, at }) =>
      now(
        Effect.map(
          Jobs.use(({ save }) =>
            save({ _tag: name, payloadSchema: Schema.Json }, payload, {
              ...(key !== undefined && { key }),
              ...(at !== undefined && { at: new Date(at) }),
            }),
          ),
          plain,
        ),
      ),
  } satisfies PlainCall;
});

/** Asks a module of the site for something, and takes its refusals and failures for its own. */
const asking = (
  { id }: AddedModule,
  doing: string,
  ask: (module: StartedModule, call: PlainCall) => Now<PlainAnswer>,
): Effect.Effect<Json, Refusal, Services | Call> =>
  Effect.gen(function* () {
    const module = (yield* AddedModules).get(id);
    const call = yield* describeCall;
    const answer = yield* fromNow(() => ask(module, call));
    if ("ok" in answer) return answer.ok;
    if ("refused" in answer) return yield* decodeRefusal(answer.refused);
    return yield* Effect.die(
      new ModuleFailed({ module: id, doing, hasWaited: true, cause: "It waited." }),
    );
  });

const { failedJobs: _, ...shownItem } = AttentionItem.fields;
const inWords = {
  title: SaidSchema,
  detail: Schema.optionalKey(SaidSchema),
  needs: PermissionSchema,
};
const FoundItem = Schema.Struct({ ...shownItem, ...inWords });
const FoundWaiting = Schema.Struct({
  ...WaitingItem.fields,
  ...inWords,
  isNamed: Schema.optionalKey(Schema.Literal(true)),
});

/** Studio's first page waits for the slowest. */
const patience = "5 seconds";

/**
 * What a module finds for Studio. All modules share that page and its menu, so one that fails, gives
 * something else or never answers must not take them from everybody.
 */
const finding = <Item>(
  { id }: AddedModule,
  find: (module: StartedModule, call: PlainCall) => Now<readonly object[]>,
  schema: Schema.Codec<Item, unknown>,
  otherwise: readonly Item[],
) =>
  Effect.gen(function* () {
    const module = (yield* AddedModules).get(id);
    const call = yield* describeCall;
    const found = yield* fromNow(() => find(module, call));
    return yield* Schema.decodeUnknownEffect(Schema.Array(schema))(found);
  }).pipe(
    Effect.timeout(patience),
    Effect.catchCause((cause) =>
      Effect.as(
        log.error(
          "A module couldn't say what needs attention",
          new ModuleFailed({
            module: id,
            doing: "attention",
            hasWaited: false,
            cause: Cause.squash(cause),
          }),
        ),
        otherwise,
      ),
    ),
  );

/** What stands there in place of its own, so that somebody hears about it. */
const silent = (id: string) => ({
  needs: "settings.edit" as const,
  section: "problem" as const,
  title: forStaff.said("added.silent", { id }),
  detail: forStaff.said("added.silentWhy"),
  count: null,
  at: null,
  by: null,
  opens: null,
});

const readFailedWork = Schema.decodeUnknownSync(
  Schema.Struct({
    needs: PermissionSchema,
    title: SaidSchema,
    advice: Schema.optionalKey(SaidSchema),
  }),
);
/** The list of failed jobs is on the same page. */
const explaining =
  (id: string, explainJob: ExplainJob): ExplainJob =>
  (name, payload) => {
    try {
      return readFailedWork(explainJob(name, payload));
    } catch {
      return {
        needs: "settings.edit",
        title: forStaff.said("added.job", { id }),
        advice: forStaff.said("job.siteAdvice"),
      };
    }
  };

const anything = { input: Schema.Record(Schema.String, Schema.Json), output: Schema.Json };

/** Its pages are under an address of its own, so that no two modules can have the same one. */
const pagesOf = (module: AddedModule): Pages<Services> =>
  HttpRouter.use(
    Effect.fnUntraced(function* (router) {
      const services = yield* Effect.context<Services>();
      const show = Effect.gen(function* () {
        const request = yield* HttpServerRequest.toWeb(yield* HttpServerRequest.HttpServerRequest);
        const started = (yield* AddedModules).get(module.id);
        const call = yield* describeCall;
        return HttpServerResponse.fromWeb(yield* Effect.promise(() => started.show(request, call)));
      });
      yield* router.add(
        "*",
        `${addedPagesPath}/${module.id}/*`,
        show.pipe(Effect.orDie, Effect.provideContext(services)),
      );
    }),
  );

const adoptOne = (module: AddedModule): Module<Services> => {
  const { id, migrations, operations, jobs, hooks, backup, has, explainJob, schedules } = module;
  return {
    id,
    migrations,
    tablePrefix: `${id.replaceAll("-", "_")}_`,
    operations: operations.map(({ name, checkInput, ...about }) => {
      const run = (input: Json) => {
        const work = asking(module, name, (started, call) => started.answer(name, input, call));
        // A waiting handler can commit on its side of the bridge before it refuses.
        return checkInput && about.waits ? Effect.andThen(Effect.orDie(writeLineNow), work) : work;
      };
      // Studio records the label that the person confirmed. Site buttons have their own line.
      return {
        name,
        about: { ...about, logging: { log: "never" } },
        ...(checkInput && {
          review: Effect.fnUntraced(function* (input: Json) {
            const refusal = yield* Effect.promise(() => checkInput(input));
            if (refusal) return yield* decodeRefusal(refusal);
          }),
        }),
        schemas: anything,
        run,
        runValues: (input) => input.viaJson(run),
      };
    }),
    work: jobs.map(({ name, payloadVersion }) => ({
      name,
      payloadVersion,
      run: (payload) =>
        asking(module, name, (started, call) => started.runJob(name, payload, call)),
    })),
    answers: hooks.map(({ hook, after }) => {
      const runAsJson = (input: Json) =>
        asking(module, hook, (started, call) => started.join(hook, input, call));
      return { hook, after, run: (input) => input.viaJson(runAsJson), runAsJson };
    }),
    schedules,
    // The clock leaves out a module that can't say it, and nobody would hear of that.
    prepare: (definition) =>
      Effect.try({
        try: () => void schedules(definition),
        catch: (cause) =>
          new Refusal({
            code: "invalid",
            message: `The module ${id} can't say what it does at a time. ${cause instanceof Error ? cause.message : String(cause)}`,
          }),
      }),
    ...(backup && { backup }),
    ...(explainJob && { explainJob: explaining(id, explainJob) }),
    ...(has.waits && {
      waits: finding(module, (started, call) => started.waits(call), FoundWaiting, []),
    }),
    ...(has.attention && {
      attention: finding(module, (started, call) => started.attention(call), FoundItem, [
        silent(id),
      ]),
    }),
    ...(has.pages && { pages: pagesOf(module) }),
  };
};

/** Why this Runtime can't work with these modules, or `null`. */
function faultIn({ protocol, modules }: Added, own: readonly string[]) {
  if (protocol !== addedProtocol)
    return "The modules of this site were built with a version of @pakshi/module that this Runtime doesn't work with. Update @pakshi/module, pakshi and @pakshi/cli to the same version, and deploy again.";
  for (const { id, operations, jobs } of modules) {
    for (const { name, who, reads, many, checkInput } of operations) {
      if (!who.staff) continue;
      const { can } = who.staff;
      if (typeof can === "string" && can.includes("-") && !isModulePermission(id, can))
        return `The operation ${name} cannot use another module's permission "${can}".`;
      if (reads) continue;
      if (typeof can !== "string" || !isModulePermission(id, can))
        return `The staff action ${name} needs a permission declared by ${id}.`;
      if (who.business || who.visitor || who.public || who.modules || many || !checkInput)
        return `Only staff can confirm ${name}, one action at a time. Rebuild the module with @pakshi/module.`;
    }
    const names = operations.map(({ name }) => name);
    const fault =
      faultInNames(id, "operation", names) ??
      faultInNames(
        id,
        "job",
        jobs.map(({ name }) => name),
      );
    if (fault !== null) return fault;
  }
  const known = new Set([...own, ...modules.map(({ id }) => id)]);
  for (const { id, hooks } of modules)
    for (const { hook, after } of hooks)
      for (const one of after)
        if (!known.has(one))
          return `The module ${id} answers ${hook} after "${one}", and there is no such module. Correct \`after\` in its answerTo.`;
  return null;
}

/**
 * Makes modules of this Runtime from those that a site added. After it, nobody knows the difference.
 * If there is a `fault` there are none, and no release that needs them can go online. `own` are the
 * IDs of Pakshi's modules.
 */
export function adopt(added: Added, own: readonly string[]) {
  const fault = faultIn(added, own);
  return { fault, modules: fault === null ? added.modules.map(adoptOne) : [] };
}
