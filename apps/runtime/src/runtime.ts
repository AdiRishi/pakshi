import { accountPages } from "@repo/accounts/runtime";
import { deployPath, restoringTable, rewindingTable } from "@repo/definition/hosting";
import { closedPath, onlyPreviewPath } from "@repo/definition/wire";
import { answerAndLog, logRoutes, type Work } from "@repo/module/host";
import { asStaff, Call, CurrentWork } from "@repo/module/runtime";
import { pretendRoutes } from "@repo/payments/pretend";
import { readStaff } from "@repo/staff/runtime";
import * as Clock from "effect/Clock";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as HttpRouter from "effect/http/HttpRouter";
import * as HttpServerResponse from "effect/http/HttpServerResponse";
import * as Layer from "effect/Layer";
import * as Redacted from "effect/Redacted";
import * as Schema from "effect/Schema";
import * as Scope from "effect/Scope";

import { type Bound, SiteObject, Versions } from "./bindings.ts";
import { calling, Host } from "./calling.ts";
import { doorHeader, type Door } from "./door.ts";
import { pages as modulePages, pagesInPreview } from "./modules.ts";
import { addressRoute, studioAddressRoute } from "./routes/addresses.ts";
import { deploymentRoutes, simulationRoutes } from "./routes/deployer.ts";
import { emailRoutes } from "./routes/emails.ts";
import { platformRoutes } from "./routes/platform.ts";
import { releaseRoute } from "./routes/release.ts";
import { siteRoutes } from "./routes/site.ts";
import { staffRoutes } from "./routes/staff.ts";
import { studioRoutes } from "./routes/studio.ts";
import { servicesOf, type Services } from "./services.ts";
import type { Host as ObjectHost } from "./shell.ts";
import { readVisitor } from "./visitor.ts";

const options = { disableLogger: true };

const readDoor = Schema.decodeUnknownSync(
  Schema.fromJsonString(
    Schema.Union([
      Schema.Struct({ door: Schema.Literal("site"), release: Schema.optionalKey(Schema.Int) }),
      Schema.Struct({ door: Schema.Literal("preview"), release: Schema.Int }),
      Schema.Struct({ door: Schema.Literal("platform") }),
      Schema.Struct({}),
    ]),
  ),
);

const whileClosed = "The records of this site are being restored. Try again in a few minutes.";

/** Says it in the form that whoever asks can read: the site's code, Studio, or a person. */
function answerWhileClosed({ door }: Door, pathname: string) {
  if (door === undefined && pathname.startsWith("/staff/"))
    return Response.json({ failed: whileClosed }, { status: 503 });
  if ((door === "site" || door === "preview") && pathname === "/call")
    return Response.json({ refused: { code: "closed", message: whileClosed } });
  return new Response(whileClosed, { status: 503, headers: { "Retry-After": "60" } });
}

/**
 * Starts the Runtime inside the site's object: all of Pakshi's logic, beside the database that the
 * object has. It builds everything once, and the object asks it with each request.
 */
export function open(host: ObjectHost<Bound>) {
  const { storage, env: bound, version, versions } = host;
  const state = { waitUntil: host.waitUntil };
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
  const base = Layer.mergeAll(Layer.succeedContext(context), logRoutes);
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
  const platform = HttpRouter.toWebHandler(platformRoutes.pipe(Layer.provideMerge(base)), options);
  const always = Layer.mergeAll(deploymentRoutes, staffRoutes, studioRoutes, studioAddressRoute);
  const own = HttpRouter.toWebHandler(
    (bound.SIMULATED ? Layer.mergeAll(always, simulationRoutes) : always).pipe(
      Layer.provideMerge(base),
    ),
    options,
  );

  const hostFor = (work: Work, release: number | null = null, onlyReads = false) =>
    Context.make(Host, { context: state, release, onlyReads }).pipe(Context.add(CurrentWork, work));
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

  const isBeingFilled = () =>
    storage.sql
      .exec("SELECT 1 FROM sqlite_schema WHERE name IN (?, ?)", restoringTable, rewindingTable)
      .toArray().length > 0;
  // Half of a site's data looks like all of it. Only a deployer begins and ends this.
  let isClosed = isBeingFilled();

  async function answer(request: Request, door: Door, work: Work): Promise<Response> {
    const { pathname } = new URL(request.url);
    const ours = hostFor(work);
    if (door.door === undefined && pathname.startsWith(`${deployPath}/`))
      try {
        return await own.handler(request, ours);
      } finally {
        isClosed = isBeingFilled();
      }
    if (isClosed) return answerWhileClosed(door, pathname);
    if (door.door === "site" || door.door === "preview") {
      const onlyReads = door.door === "preview";
      const host = hostFor(work, door.release, onlyReads);
      if (pathname === "/call") return calls.handler(request, host);
      const page = showPage(request, host, onlyReads ? previewed : pages);
      return run(calling({ actor: "visitor", visitor: readVisitor(request) }, page), host);
    }
    if (door.door === "platform") return platform.handler(request, ours);
    if (pathname.startsWith("/pakshi/files/"))
      return run(calling({ actor: "visitor" }, showFileToStaff(request, ours)), ours);
    return own.handler(request, ours);
  }

  return {
    fetch(request: Request): Promise<Response> {
      const door: Door = readDoor(request.headers.get(doorHeader) ?? "{}");
      return answerAndLog(
        request,
        { door: door.door ?? "studio", isQuiet: Boolean(bound.SIMULATED) },
        (work) => answer(request, door, work),
      );
    },
  };
}
