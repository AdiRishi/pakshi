import {
  InvalidInput,
  type Delivery,
  type InvocationServices,
  type JobFailure,
  type StaffOperation,
  type StaffRequest,
} from "@pakshi/runtime";
import type { Json, ModuleCall } from "@repo/protocol";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

import type { LoadedModules } from "./modules.ts";

const unknown = (message: string) => new InvalidInput({ message });

function own<Value>(record: Readonly<Record<string, Value>> | undefined, key: string) {
  return record && Object.hasOwn(record, key) ? record[key] : undefined;
}

export const invokeSite = Effect.fnUntraced(function* (
  modules: LoadedModules,
  { module, operation, input }: ModuleCall,
): Effect.fn.Return<Json, Error, InvocationServices> {
  const handler = own(modules.get(module)?.handlers.site, operation);
  if (!handler) return yield* unknown(`This site has no ${module}.${operation} operation.`);
  return yield* handler.run(input);
});

export const requestSite = Effect.fnUntraced(function* (
  modules: LoadedModules,
  module: string,
  request: Request,
): Effect.fn.Return<Response, Error, InvocationServices> {
  const handler = modules.get(module)?.handlers.http;
  return handler ? yield* handler(request) : new Response("Not found", { status: 404 });
});

/** `/webhooks/<module>/<name>` */
export const receiveWebhook = Effect.fnUntraced(function* (
  modules: LoadedModules,
  request: Request,
): Effect.fn.Return<Response, Error, InvocationServices> {
  const [, , module = "", name = "", ...rest] = new URL(request.url).pathname.split("/");
  const handler = own(modules.get(module)?.handlers.webhooks, name);
  return handler && !rest.length
    ? yield* handler(request)
    : new Response("Not found", { status: 404 });
});

export type FoundOperation = {
  /** A member needs any one of these. */
  readonly permissions: readonly string[];
} & (
  | { readonly run: StaffOperation["run"]; readonly raw?: never }
  | { readonly raw: StaffRequest["run"]; readonly run?: never }
);

/** `/api/<module>/<operation>`, with each permission named as `<module>.<permission>`. */
export function findStaffOperation(modules: LoadedModules, path: string): FoundOperation | null {
  const [, api, module = "", name = "", ...rest] = path.split("/");
  if (api !== "api" || rest.length) return null;
  const handlers = modules.get(module)?.handlers;
  const permissions = ({ permission }: Pick<StaffOperation, "permission">) => {
    const own = [permission].flat().map((id) => `${module}.${id}`);
    const including = [...modules].flatMap(
      ([
        other,
        {
          module: { permissions: declared },
        },
      ]) =>
        Object.entries(declared).flatMap(([id, { includes = [] }]) =>
          includes.some((included) => own.includes(included)) ? [`${other}.${id}`] : [],
        ),
    );
    return [...own, ...including];
  };
  const operation = own(handlers?.staff, name);
  if (operation) return { permissions: permissions(operation), run: operation.run };
  const request = own(handlers?.staffHttp, name);
  return request ? { permissions: permissions(request), raw: request.run } : null;
}

const ScheduledPayload = Schema.Struct({
  scheduledAt: Schema.DateFromString,
  manual: Schema.Boolean,
});

export const runJob = Effect.fnUntraced(function* (
  modules: LoadedModules,
  {
    module,
    name,
    payload,
  }: { readonly module: string; readonly name: string; readonly payload: Json },
  delivery: Delivery,
): Effect.fn.Return<void, Error, InvocationServices> {
  const handlers = modules.get(module)?.handlers;
  if (name.startsWith("schedule:")) {
    const schedule = handlers?.schedules?.find((entry) => "schedule:" + entry.name === name);
    if (schedule) {
      const run = yield* Schema.decodeUnknownEffect(ScheduledPayload)(payload);
      return yield* schedule.run({ ...delivery, ...run });
    }
  }
  const handler = handlers?.jobs?.find((entry) => entry.name === name);
  if (!handler) return yield* unknown(`The live release has no ${module} job named ${name}.`);
  return yield* handler.run(payload, delivery);
});

/** Tells a module that the queue has stopped trying one of its jobs. */
export const jobGaveUp = Effect.fnUntraced(function* (
  modules: LoadedModules,
  { module, name, payload }: { module: string; name: string; payload: Json },
  failure: JobFailure,
): Effect.fn.Return<void, Error, InvocationServices> {
  const handler = modules.get(module)?.handlers.jobs?.find((entry) => entry.name === name);
  if (handler?.gaveUp) yield* handler.gaveUp(payload, failure);
});
