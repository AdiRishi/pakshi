import type * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as HttpRouter from "effect/http/HttpRouter";
import * as Layer from "effect/Layer";
import { exports } from "cloudflare:workers";
import { expect, it } from "vitest";

import { studiosRoutes } from "../../src/routes/own-address.ts";
import { rows } from "../support/database.ts";
import { openAsOwner, openSite, siteOf, studioAddress } from "../support/studio.ts";

/** Every address that a page of Studio can ask, with an example in place of each name in it. */
async function addressesOfStudio() {
  const found: { method: string; path: string }[] = [];
  const noting = Layer.effect(
    HttpRouter.HttpRouter,
    Effect.map(HttpRouter.make, (router) => ({
      ...router,
      add: (...[method, path, ...rest]: Parameters<typeof router.add>) => {
        found.push({ method, path });
        return router.add(method, path, ...rest);
      },
      addAll: (routes: Parameters<typeof router.addAll>[0]) => {
        found.push(...routes.map(({ method, path }) => ({ method, path })));
        return router.addAll(routes);
      },
    })),
  );
  const routes = studiosRoutes(true).pipe(Layer.provide(noting));
  await Effect.runPromise(Effect.scoped(Layer.build(routes)));
  return found.map(({ method, path }) => ({
    method: method === "*" ? "POST" : method,
    path: path.replaceAll(/:\w+/gu, "GB").replace("*", "some"),
  }));
}
