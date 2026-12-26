import type {
  DurableObjectLocationHint,
  DurableObjectNamespace,
  DurableObjectState,
  Fetcher,
  MessageBatch,
  R2Bucket,
} from "@cloudflare/workers-types";
import {
  deadQueueEnding,
  deployPath,
  siteObjectName,
  versionHeaderName,
} from "@repo/definition/hosting";
import { type JobDelivery, type JobOutcome } from "@repo/definition/wire";
import { withStoredBody } from "@repo/module/host";
import { DurableObject, WorkerEntrypoint } from "cloudflare:workers";

import { doorHeader, type Door } from "./door.ts";
import { studioAssets, studioFile } from "./studio-files.ts";

/*
 * The part of the Runtime Worker that stays when Pakshi's version changes. The Worker itself only
 * passes requests on, and sends the files that need no decision. The site's object owns the
 * database, and holds the versions of the Runtime that the script has, each a module of it. One
 * row says which of them visitors get. So a new version can make its tables and be tested on the
 * site's real data while the other one goes on, and the switch and the way back are one write.
 * Cloudflare can't do that for code in an object: its own way to test a version beside the live
 * one stops at the Worker.
 */

/**
 * What a version of the Runtime gets from the object that runs it.
 *
 * This is a contract between versions of Pakshi, and it may only grow. The shell comes from the
 * newest version in the script, and an older Runtime runs inside it until a deployment has
 * switched. So nothing here may go away or change its meaning, and a new member has to be
 * optional for a Runtime that doesn't know it. The same holds for the header that says the door,
 * for the addresses `/job` and `/clock` that the Worker asks, and for the header that names a
 * stored file.
 */
export interface Host<Bound> {
  /** The object's database. */
  readonly storage: DurableObjectState["storage"];
  /** Keeps the object awake for work that goes on after an answer. */
  readonly waitUntil: (work: Promise<unknown>) => void;
  /**
   * Starts the object again once this answer has left, as after its database was taken to another
   * moment.
   */
  readonly restart: () => void;
  readonly env: Bound;
  /** Pakshi's version with a hash of this Runtime's files. */
  readonly version: string;
  readonly versions: {
    /** All that the script has. */
    readonly all: readonly string[];
    /** The one that visitors get. */
    readonly live: () => string;
    readonly switchTo: (version: string) => void;
  };
}

interface Runtime {
  readonly fetch: (request: Request) => Promise<Response>;
}

/** What the module of a version exports. */
interface RuntimeModule<Bound> {
  readonly open: (host: Host<Bound>) => Runtime;
}

/** The versions by name. The first is live until a row says otherwise. */
export interface Versions<Bound> {
  readonly [version: string]: () => Promise<RuntimeModule<Bound>>;
}

interface ShellBound {
  /** The site's object. */
  readonly OBJECT: DurableObjectNamespace;
  /** Where Cloudflare should make the object. It only counts for the first request to it. */
  readonly LOCATION_HINT?: DurableObjectLocationHint;
  /** The site's bucket. The object says which file an answer is, and the Worker sends it. */
  readonly FILES: R2Bucket;
  /** Studio's files. */
  readonly STUDIO?: Fetcher;
  readonly SITE_ADDRESS: string;
}

const liveKey = "pakshi/live";

/** Only a deployment names a version, and each version checks its key itself. */
const namesVersion = (request: Request) =>
  request.headers.get(doorHeader) === "{}" && new URL(request.url).pathname.startsWith(deployPath);

export function shell<Bound extends ShellBound>(versions: Versions<Bound>) {
  const all = Object.keys(versions);
  const [first = ""] = all;

  /**
   * The Runtime Worker itself. It has no logic: it finds the site's object and passes on what
   * comes, with the door that it came through. Two things never wake the object or pass through
   * it: the files of Studio that a browser keeps, and the bytes of a file once the object has said
   * that somebody may have it.
   */
  class Entrance extends WorkerEntrypoint<Bound, Door> {
    #ask(request: Request, door: Door) {
      const headers = new Headers(request.headers);
      headers.set(doorHeader, JSON.stringify(door));
      const { OBJECT, LOCATION_HINT: locationHint } = this.env;
      return OBJECT.get(OBJECT.idFromName(siteObjectName), {
        ...(locationHint && { locationHint }),
      }).fetch(new Request(request, { headers }));
    }

    override async fetch(request: Request) {
      const { props } = this.ctx;
      const { pathname } = new URL(request.url);
      const { FILES, STUDIO, SITE_ADDRESS: siteAddress } = this.env;
      if (props.door === undefined && request.method === "GET" && pathname.startsWith(studioAssets))
        return studioFile(STUDIO, { request, path: pathname, siteAddress });
      return withStoredBody(FILES, await this.#ask(request, props));
    }

    /** Each job succeeds or fails alone, so one that fails doesn't make the queue repeat the others. */
    override async queue({ queue, messages }: MessageBatch<JobDelivery["job"]>) {
      await Promise.all(
        messages.map(async (message) => {
          const delivery: JobDelivery = {
            job: message.body,
            attempts: message.attempts,
            dead: queue.endsWith(deadQueueEnding),
          };
          try {
            const answer = await this.#ask(
              new Request("https://runtime/job", {
                method: "POST",
                body: JSON.stringify(delivery),
              }),
              { door: "platform" },
            );
            // SAFETY: the Runtime in this Worker's own object wrote the answer.
            const { again } = (await answer.json()) as JobOutcome;
            if (again === null) message.ack();
            else message.retry({ delaySeconds: again });
          } catch {
            // The object started again in the middle, as after a deployment, or a restore is under way.
            message.retry();
          }
        }),
      );
    }

    override async scheduled() {
      await this.#ask(new Request("https://runtime/clock", { method: "POST" }), {
        door: "platform",
      });
    }
  }

  /** The site's object: its database, and the Runtime that runs beside it. */
  class SiteObject extends DurableObject<Bound> {
    readonly #open = new Map<string, Promise<Runtime>>();
    #live: string | undefined;

    /** A row that names a version which this script doesn't have counts for nothing. */
    get #liveVersion() {
      if (this.#live === undefined) {
        const saved = this.ctx.storage.kv.get<string>(liveKey);
        this.#live = saved !== undefined && Object.hasOwn(versions, saved) ? saved : first;
      }
      return this.#live;
    }

    #runtime(version: string, load: Versions<Bound>[string]) {
      const known = this.#open.get(version);
      if (known) return known;
      const opened = load().then(({ open }) =>
        open({
          storage: this.ctx.storage,
          waitUntil: (work) => this.ctx.waitUntil(work),
          restart: () =>
            this.ctx.waitUntil(
              scheduler
                .wait(0)
                .then(() => this.ctx.abort("The site's database went to another moment.")),
            ),
          env: this.env,
          version,
          versions: {
            all,
            live: () => this.#liveVersion,
            switchTo: (next) => {
              this.ctx.storage.kv.put(liveKey, next);
              this.#live = next;
            },
          },
        }),
      );
      this.#open.set(version, opened);
      return opened;
    }

    override async fetch(request: Request) {
      const named = namesVersion(request) ? request.headers.get(versionHeaderName) : null;
      const version = named ?? this.#liveVersion;
      // Anybody can send the header, and an object has more names than its versions.
      const load = Object.hasOwn(versions, version) ? versions[version] : undefined;
      if (!load) return new Response("This Runtime has no such version.", { status: 404 });
      return (await this.#runtime(version, load)).fetch(request);
    }
  }

  return { Entrance, SiteObject };
}
