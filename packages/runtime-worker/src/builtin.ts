/**
 * TEMPORARY. Presents auth as a module, so the site's connection and the release loader
 * have one path. The port of Auth deletes this file, and its settings from
 * @repo/module-plan's builtin.ts. Build nothing new on this file.
 */
import { Caller, defineModule, Users, type RuntimeModule } from "@pakshi/runtime";
import { expireReports } from "@repo/diagnostics";
import type { BuiltinConfig } from "@repo/module-plan";
import type { ModuleEntry } from "@repo/runtime-context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";

import { siteAuth, type AuthBindings } from "./auth.ts";
import { drainOrders, shopModules, type ShopBindings } from "./shop.ts";
import { unported } from "./unported.ts";

export interface BuiltinBindings extends AuthBindings, ShopBindings {
  readonly DB: D1Database;
  readonly SITE_ORIGIN?: string;
  readonly MODE?: string;
  readonly STAFF_PROJECT?: string;
  readonly STAFF_ORIGIN?: string;
}

const none = Schema.Struct({});

const attempt = <A>(run: () => Promise<A>) =>
  Effect.tryPromise({
    try: run,
    catch: (error) => (error instanceof Error ? error : new Error(String(error))),
  });

function authModule(env: BuiltinBindings, config: BuiltinConfig) {
  return defineModule({
    name: "auth",
    options: none,
    provides: [Users],
    layer: () =>
      Layer.succeed(Users, {
        current: (cookie) =>
          Effect.promise(
            async () => (await siteAuth(env, config)?.auth.currentUser(cookie)) ?? null,
          ),
      }),
    make: () =>
      Effect.succeed({
        site: {
          currentUser: unported(Schema.Null, () => Effect.flatMap(Caller, ({ user }) => user)),
        },
        http: (request) =>
          attempt(
            async () =>
              (await siteAuth(env, config)?.auth.handle(request)) ??
              new Response(null, { status: 404 }),
          ),
        prepare: () =>
          Effect.succeed(
            attempt(async () => {
              const signIn = siteAuth(env, config);
              await signIn?.auth.initialize();
              await signIn?.mailbox?.initialize();
            }),
          ),
      }),
  });
}

export function builtinModules(
  env: BuiltinBindings,
  config: BuiltinConfig,
  handlers: readonly string[],
): ModuleEntry[] {
  const modules: RuntimeModule[] = [];
  if (config.auth) modules.push(authModule(env, config));
  modules.push(...shopModules(env, config, handlers));
  return modules.map((module) => ({ module, options: {} }));
}

/** The unported features still keep their own work queues, which cron empties. */
export async function drainBuiltins(env: BuiltinBindings, config: BuiltinConfig) {
  await Promise.all([
    Effect.runPromise(drainOrders(env, config)),
    config.access && Effect.runPromise(expireReports(env.DB)),
  ]);
}
