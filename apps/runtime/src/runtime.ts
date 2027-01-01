import { accountPages } from "@repo/accounts/runtime";
import { OnPublish } from "@repo/data/runtime";
import type { SiteDefinition } from "@repo/definition";
import {
  type BackupAction,
  type Night,
  answerUnknownRelease,
  deployPath,
  releaseHeaderName,
  releasePath,
  restoredTable,
  restoringTable,
  rewindingTable,
  whichReleasePath,
} from "@repo/definition/hosting";
import {
  appUserHeader,
  closedPath,
  onlyPreviewPath,
  publicReadHeader,
  publicReadSeconds,
  requestingPage,
} from "@repo/definition/wire";
import { findRelease } from "@repo/kernel";
import { answerAndLog, logRoutes, type Work } from "@repo/module/host";
import { asStaff, Call, CurrentWork, Refusal } from "@repo/module/runtime";
import { sayClosed } from "@repo/pages";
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

import { openWork } from "./background.ts";
import { backUpNight } from "./backup/night.ts";
import { modeOf, type Bound, SiteObject, Versions } from "./bindings.ts";
import { calling, Host } from "./calling.ts";
import { doorHeader, type Door } from "./door.ts";
import { followSite } from "./follow-site.ts";
import { pages as modulePages, pagesInPreview } from "./modules.ts";
import { addressRoute } from "./routes/addresses.ts";
import { deploymentRoutes, inboxRoutes } from "./routes/deployer.ts";
import { browserRoutes, publicPages } from "./routes/own-address.ts";
import { releaseRoute } from "./routes/release.ts";
import * as routes from "./routes/simulation.ts";
import { siteRoutes } from "./routes/site.ts";
import { servicesOf, type Services } from "./services.ts";
import type { Host as ObjectHost } from "./shell.ts";
import { readVisitor } from "./visitor.ts";

const options = { disableLogger: true };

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
  why: "closed" | "soon",
  site: SiteDefinition | null,
): Response {
  const { pathname } = new URL(url);
  const wanted = headers.get("Pakshi-Language") ?? headers.get("Accept-Language") ?? "";
  const { text, language } = sayClosed(why, wanted, site);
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
  const mode = modeOf(bound);
  const local = LOCAL_BUILD && mode === "local" ? routes : undefined;
  /** What goes on after an answer can save a job. */
  const state = {
    waitUntil: (after: Promise<unknown>) => host.waitUntil(after.finally(() => jobs.plan())),
  };
  const key = Redacted.make(host.key);
  const services = servicesOf({
    bound,
    storage,
    key,
    waitUntil: host.waitUntil,
    begin: () => jobs.begin(),
  }).pipe(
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
  const visitorRoutes = Layer.mergeAll(modulePages, accountPages, addressRoute, openAgain);
  const pages = HttpRouter.toWebHandler(
    Layer.mergeAll(
      visitorRoutes,
      mode === "live" ? Layer.empty : pretendRoutes,
      local?.emailRoutes ?? Layer.empty,
    ).pipe(Layer.provideMerge(base)),
    options,
  );
  /** All that a build needs to look as it should. Nothing here changes anything. */
  const previewed = HttpRouter.toWebHandler(
    Layer.mergeAll(
      pagesInPreview,
      addressRoute,
      openAgain,
      HttpRouter.add("*", "/*", HttpServerResponse.redirect(onlyPreviewPath, { status: 303 })),
    ).pipe(Layer.provideMerge(base)),
    options,
  );
  /** A command needs a deployer's key. A staff cookie has no meaning here. */
  const deployer = HttpRouter.toWebHandler(
    Layer.mergeAll(
      deploymentRoutes,
      mode === "preview" ? inboxRoutes : (local?.simulationRoutes ?? Layer.empty),
    ).pipe(Layer.provideMerge(base)),
    options,
  );
  const outside = HttpRouter.toWebHandler(publicPages.pipe(Layer.provideMerge(base)), options);
  const studio = HttpRouter.toWebHandler(
    HttpRouter.addAll(browserRoutes).pipe(Layer.provideMerge(base)),
    options,
  );

  /** `work` is the request, or `null` for what the site does by itself. */
  const hostFor = (work: Work | null, release: number | null = null, onlyReads = false) =>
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
      hostFor(null),
    );

  const isBeingFilled = () =>
    storage.sql
      .exec("SELECT 1 FROM sqlite_schema WHERE name IN (?, ?)", restoringTable, rewindingTable)
      .toArray().length > 0;
  // Half of a site's data looks like all of it. Only a deployer begins and ends this.
  let isClosed = isBeingFilled();
  /** The jobs of a backup wait until its site is there. */
  const isRestored = () =>
    storage.sql.exec("SELECT 1 FROM sqlite_schema WHERE name = ?", restoredTable).toArray().length >
    0;
  let waitsForSite = isRestored();
  // A backup can include older prepared releases that never went live.
  const isRestoreCandidate = (door: Door) =>
    door.door === "site" &&
    door.release !== undefined &&
    storage.sql.exec(`SELECT 1 FROM ${restoredTable} WHERE id = ?`, String(door.release)).toArray()
      .length > 0;

  const jobs = openWork({
    storage,
    waitUntil: host.waitUntil,
    wakeAt: host.wakeAt,
    run: (one) => run(one, hostFor(null)),
    // Without tables there is nothing to do. A test and a developer's computer move the time themselves.
    isOpen: () =>
      !isClosed && !waitsForSite && !host.resting.get() && local === undefined && hasTables(),
    isLive: () => versions.live() === version,
    mostAMinute: Number(bound.JOBS_A_MINUTE ?? Infinity),
  });

  const follower = bound.FOLLOWS_SITE
    ? followSite({
        site: bound.SITE,
        storage,
        worker: bound.VERSION?.id ?? null,
        run: (one) => run(one, hostFor(null)),
        waitUntil: state.waitUntil,
        wakeAt: host.wakeAt,
      })
    : null;

  /** What the site sends about itself. It can have been deployed a moment ago. */
  async function introduce(site: ReturnType<typeof followSite>, request: Request) {
    try {
      await site.introduce(await request.text());
      return new Response(null, { status: 204 });
    } catch (error) {
      if (!(error instanceof Refusal)) throw error;
      const refused = [error.message, error.fix ?? ""].join(" ").trim();
      return Response.json({ refused }, { status: 422 });
    }
  }

  let knowsItself = false;
  async function findOut() {
    if (knowsItself) return true;
    knowsItself = await host.knowsItself();
    // What it has found out can have closed the site.
    isClosed = isBeingFilled();
    return knowsItself;
  }

  const lifetime = publicReadSeconds * 1000;
  // Online, a previous instance can have left answers at the edge.
  let keptUntil = local ? 0 : Date.now() + lifetime;

  async function answer(request: Request, door: Door, work: Work): Promise<Response> {
    const { pathname } = new URL(request.url);
    const ours = hostFor(work);
    if (!(await findOut())) return answerWhileClosed(request, door, "soon", await findDefinition());
    if (follower && !isClosed) {
      await follower.ready();
      if (door.door === undefined) await follower.lookForStaff();
    }
    const source = door.door === undefined ? requestingPage(request) : null;
    if (door.door === undefined && source !== "other" && pathname.startsWith(`${deployPath}/`))
      try {
        return await deployer.handler(request, ours);
      } finally {
        isClosed = isBeingFilled();
        waitsForSite = isRestored();
      }
    if (isClosed || (waitsForSite && !isRestoreCandidate(door)))
      return answerWhileClosed(request, door, "closed", await findDefinition());
    if (!hasTables()) return answerWhileClosed(request, door, "soon", null);
    if (door.door === "site" || door.door === "preview") {
      if (follower && pathname === releasePath) return introduce(follower, request);
      const name = request.headers.get(releaseHeaderName);
      const found = follower && name !== null ? await follower.numberOf(name) : undefined;
      if (found === null) return answerUnknownRelease();
      const onlyReads = door.door === "preview";
      const host = hostFor(work, door.release ?? found, onlyReads);
      if (pathname === whichReleasePath && (request.method === "GET" || request.method === "HEAD"))
        return run(releaseRoute, host);
      if (pathname === "/call") {
        if (request.headers.has(publicReadHeader)) keptUntil = Date.now() + lifetime;
        return calls.handler(request, host);
      }
      const page = showPage(request, host, onlyReads ? previewed : pages);
      return run(
        calling(
          {
            actor: "visitor",
            visitor: readVisitor(request),
            appUser: request.headers.get(appUserHeader),
          },
          page,
        ),
        host,
      );
    }
    if (mode !== "live" && pathname.startsWith("/simulation/"))
      return deployer.handler(request, ours);
    if (source !== "own") return outside.handler(request, ours);
    if (pathname.startsWith("/pakshi/files/"))
      return run(calling({ actor: "visitor" }, showFileToStaff(request, ours)), ours);
    // Studio and the site have different origins, so the site cannot recognise the publisher.
    let until = 0;
    const staff = Context.add(ours, OnPublish, () => {
      until = keptUntil;
    });
    const response = await studio.handler(request, staff);
    const left = until - Date.now();
    if (left > 0) await scheduler.wait(left);
    return response;
  }

  return {
    backup: (night: Night, action: BackupAction) =>
      backUpNight(storage, bound.FILES, version, night, action),
    async fetch(request: Request): Promise<Response> {
      const door: Door = readDoor(request.headers.get(doorHeader) ?? "{}");
      try {
        return await answerAndLog(
          request,
          { door: door.door ?? "studio", isQuiet: Boolean(local) },
          (work) => answer(request, door, work),
        );
      } finally {
        jobs.plan();
      }
    },
    /** The object calls it at the time that `wakeAt` said. */
    async wake() {
      if (!follower || isClosed) return jobs.wake();
      await follower.ready();
      // The jobs don't wait for the site. They can fail for want of a live release that this Runtime
      // can read, and a look can bring one.
      const [next, nextLook] = await Promise.allSettled([jobs.wake(), follower.wake()]);
      jobs.plan();
      if (next.status === "rejected") throw next.reason;
      return Math.min(next.value, nextLook.status === "fulfilled" ? nextLook.value : Infinity);
    },
  };
}
