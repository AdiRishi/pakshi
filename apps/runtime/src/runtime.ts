import { accountPages } from "@repo/accounts/runtime";
import type { SiteDefinition } from "@repo/definition";
import { deployPath, restoringTable, rewindingTable } from "@repo/definition/hosting";
import { closedPath, onlyPreviewPath } from "@repo/definition/wire";
import { findRelease } from "@repo/kernel";
import { asStaff, Call } from "@repo/module/runtime";
import { sayClosed } from "@repo/pages";
import { pretendRoutes } from "@repo/payments/pretend";
import { readStaff } from "@repo/staff/runtime";
import * as Cause from "effect/Cause";
import * as Clock from "effect/Clock";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as HttpRouter from "effect/http/HttpRouter";
import * as HttpServerResponse from "effect/http/HttpServerResponse";
import * as Layer from "effect/Layer";
import * as Redacted from "effect/Redacted";
import * as Schema from "effect/Schema";
import * as Scope from "effect/Scope";

import { openWork } from "./background.ts";
import { type Bound, SiteObject, Versions } from "./bindings.ts";
import { calling, Host } from "./calling.ts";
import { doorHeader, type Door } from "./door.ts";
import { pages as modulePages, pagesInPreview } from "./modules.ts";
import { addressRoute, studioAddressRoute } from "./routes/addresses.ts";
import { deploymentRoutes, simulationRoutes } from "./routes/deployer.ts";
import { emailRoutes } from "./routes/emails.ts";
import { releaseRoute } from "./routes/release.ts";
import { siteRoutes } from "./routes/site.ts";
import { staffRoutes } from "./routes/staff.ts";
import { studioRoutes } from "./routes/studio.ts";
import { servicesOf, type Services } from "./services.ts";
import type { Host as ObjectHost } from "./shell.ts";
import { readVisitor } from "./visitor.ts";

// Cloudflare logs every request itself, but not why one failed.
const options = { disableLogger: true };
const isRouteNotFound = Schema.is(
  Schema.Struct({ reason: Schema.TaggedStruct("RouteNotFound", {}) }),
);
const logFailures = HttpRouter.middleware(
  Effect.tapCause((cause) =>
    // Anybody can ask for an address that doesn't exist.
    isRouteNotFound(Cause.squash(cause)) ? Effect.void : Effect.logError("A request failed", cause),
  ),
  { global: true },
);

const readDoor = Schema.decodeUnknownSync(
  Schema.fromJsonString(
    Schema.Union([
      Schema.Struct({ door: Schema.Literal("site"), release: Schema.optionalKey(Schema.Int) }),
      Schema.Struct({ door: Schema.Literal("preview"), release: Schema.Int }),
      Schema.Struct({}),
    ]),
  ),
);

/** Says it in the form that whoever asks can read: the site's code, Studio, or a person. */
function answerWhileClosed(
  { url, headers }: Request,
  { door }: Door,
  site: SiteDefinition | null,
): Response {
  const { pathname } = new URL(url);
  const wanted = headers.get("Pakshi-Language") ?? headers.get("Accept-Language") ?? "";
  const { text, language } = sayClosed(wanted, site);
  if (door === undefined && pathname.startsWith("/staff/"))
    return Response.json({ failed: text }, { status: 503 });
  if ((door === "site" || door === "preview") && pathname === "/call")
    return Response.json({ refused: { code: "closed", message: text } });
  return new Response(text, {
    status: 503,
    headers: {
      "Content-Type": "text/plain; charset=utf-8",
      "Content-Language": language,
      "Retry-After": "60",
    },
  });
}

/**
 * Starts the Runtime inside the site's object: all of Pakshi's logic, beside the database that the
 * object has. It builds everything once, and the object asks it with each request.
 */
export function open(host: ObjectHost<Bound>) {
  const { storage, env: bound, version, versions } = host;
  /** What goes on after an answer can save a job. */
  const state = {
    waitUntil: (after: Promise<unknown>) => host.waitUntil(after.finally(() => work.plan())),
  };
  const key = Redacted.make(host.key);
  const services = servicesOf(bound, storage, key).pipe(
    Layer.provideMerge(
      Layer.mergeAll(
        Layer.succeed(Versions, { own: version, ...versions }),
        Layer.succeed(SiteObject, { ...host, key }),
      ),
    ),
  );
  const context = Effect.runSync(Layer.buildWithScope(services, Scope.makeUnsafe()));
  const base = Layer.mergeAll(Layer.succeedContext(context), logFailures);
  // One router for each door, so that nobody reaches through one what belongs to another.
  const calls = HttpRouter.toWebHandler(siteRoutes.pipe(Layer.provideMerge(base)), options);
  /** For whoever loads the page again after the records are back. */
  const openAgain = HttpRouter.add(
    "GET",
    closedPath,
    HttpServerResponse.redirect("/", { status: 303 }),
  );
  const visitorRoutes = Layer.mergeAll(
    modulePages,
    accountPages,
    releaseRoute,
    addressRoute,
    openAgain,
  );
  const pages = HttpRouter.toWebHandler(
    (bound.SIMULATED
      ? Layer.mergeAll(visitorRoutes, pretendRoutes, emailRoutes)
      : visitorRoutes
    ).pipe(Layer.provideMerge(base)),
    options,
  );
  /** All that a build needs to look as it should. Nothing here changes anything. */
  const previewed = HttpRouter.toWebHandler(
    Layer.mergeAll(
      pagesInPreview,
      addressRoute,
      releaseRoute,
      openAgain,
      HttpRouter.add("*", "/*", HttpServerResponse.redirect(onlyPreviewPath, { status: 303 })),
    ).pipe(Layer.provideMerge(base)),
    options,
  );
  const always = Layer.mergeAll(deploymentRoutes, staffRoutes, studioRoutes, studioAddressRoute);
  const own = HttpRouter.toWebHandler(
    (bound.SIMULATED ? Layer.mergeAll(always, simulationRoutes) : always).pipe(
      Layer.provideMerge(base),
    ),
    options,
  );

  const hostFor = (release: number | null = null, onlyReads = false) =>
    Context.make(Host, { context: state, release, onlyReads });
  const run = <A, E>(
    work: Effect.Effect<A, E, Services | Versions | SiteObject | Host>,
    host: Context.Context<Host>,
  ) => Effect.runPromiseWith(Context.merge(context, host))(work);

  /** Answers with a page or a file, for the visitor or the member of staff in `Call`. */
  const showPage = Effect.fnUntraced(function* (
    request: Request,
    host: Context.Context<Host>,
    routes: typeof pages = pages,
  ) {
    const within = Context.add(host, Call, yield* Call).pipe(
      // The router starts anew, and a test may have moved the time.
      Context.add(Clock.Clock, yield* Clock.Clock),
    );
    return yield* Effect.promise(() => routes.handler(request, within));
  });

  /** Studio shows the site's photos and documents, under the same paths as the site does. */
  const showFileToStaff = Effect.fnUntraced(function* (
    request: Request,
    host: Context.Context<Host>,
  ) {
    const staff = yield* readStaff(request);
    if (!staff) return new Response("Not found", { status: 404 });
    return yield* showPage(request, host).pipe(
      Effect.provideService(Call, { ...(yield* Call), ...asStaff(staff) }),
    );
  });

  let isPrepared = false;
  /** Whether a deployment has made the tables of the jobs. */
  const hasTables = () =>
    (isPrepared ||=
      storage.sql.exec("SELECT 1 FROM sqlite_schema WHERE name = 'pakshi_jobs'").toArray().length >
      0);

  /** That of the live release, or `null` before the tables have one. */
  const findDefinition = () =>
    run(
      findRelease("live").pipe(
        Effect.map(({ definition }) => definition),
        Effect.catchCause(() => Effect.succeed(null)),
      ),
      hostFor(),
    );

  const isBeingFilled = () =>
    storage.sql
      .exec("SELECT 1 FROM sqlite_schema WHERE name IN (?, ?)", restoringTable, rewindingTable)
      .toArray().length > 0;
  // Half of a site's data looks like all of it. Only a deployer begins and ends this.
  let isClosed = isBeingFilled();

  const work = openWork({
    storage,
    life: host.life,
    waitUntil: host.waitUntil,
    wakeAt: host.wakeAt,
    run: (one) => run(one, hostFor()),
    // Without tables there is nothing to do. A test and a developer's computer move the time themselves.
    isOpen: () =>
      !isClosed && !host.resting.get() && bound.SIMULATED === undefined && hasTables(),
    mostAMinute: Number(bound.JOBS_A_MINUTE ?? Infinity),
  });

  async function answer(request: Request): Promise<Response> {
    const door: Door = readDoor(request.headers.get(doorHeader) ?? "{}");
    const { pathname } = new URL(request.url);
    if (door.door === undefined && pathname.startsWith(`${deployPath}/`))
      try {
        return await own.handler(request, hostFor());
      } finally {
        isClosed = isBeingFilled();
        // A deployment can change what is planned, and a command can have opened the site again.
        if (request.method !== "GET") work.soon();
      }
    if (isClosed) return answerWhileClosed(request, door, await findDefinition());
    if (door.door === "site" || door.door === "preview") {
      const onlyReads = door.door === "preview";
      const host = hostFor(door.release, onlyReads);
      if (pathname === "/call") return calls.handler(request, host);
      const page = showPage(request, host, onlyReads ? previewed : pages);
      return run(calling({ actor: "visitor", visitor: readVisitor(request) }, page), host);
    }
    if (pathname.startsWith("/pakshi/files/"))
      return run(calling({ actor: "visitor" }, showFileToStaff(request, hostFor())), hostFor());
    return own.handler(request, hostFor());
  }

  return {
    async fetch(request: Request): Promise<Response> {
      try {
        return await answer(request);
      } finally {
        work.plan();
      }
    },
    /** The object calls it at the time that `wakeAt` said. */
    wake: () => work.wake(),
  };
}
