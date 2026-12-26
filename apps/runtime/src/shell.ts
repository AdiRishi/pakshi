import type {
  DurableObjectLocationHint,
  DurableObjectNamespace,
  DurableObjectState,
  Fetcher,
  ImagesBinding,
  MessageBatch,
  R2Bucket,
} from "@cloudflare/workers-types";
import {
  deadQueueEnding,
  deployPath,
  siteObjectName,
  staffCallPath,
  staffSignInPath,
  versionHeaderName,
} from "@repo/definition/hosting";
import { newSecret } from "@repo/definition/values";
import { type JobDelivery, type JobOutcome } from "@repo/definition/wire";
import { withStoredBody } from "@repo/files/runtime";
import { answerBroken, requestIdOf } from "@repo/module/host";
import { problemOf, writeLine } from "@repo/module/log";
import {
  madeKeysHeader,
  mostWithPassword,
  wantedKeysHeader,
  withMadeKeys,
} from "@repo/staff/runtime";
import { DurableObject, WorkerEntrypoint } from "cloudflare:workers";

import { againHeader, doorHeader, type Door } from "./door.ts";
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
 * for the addresses `/job` and `/clock` that the Worker asks, and for the headers that name a stored
 * file, that say that a question comes a second time, and that ask for the keys of passwords.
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
  /**
   * Signs what lasts, such as sessions and the addresses of private files. The object makes it once,
   * and nobody else ever has it. It isn't in a backup.
   */
  readonly key: string;
  /** Makes another key. The next request already gets a Runtime with it. */
  readonly renewKey: () => void;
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
  /** Makes the smaller copies of photos. */
  readonly IMAGES: ImagesBinding;
  /** Studio's files. */
  readonly STUDIO?: Fetcher;
  readonly SITE_ADDRESS: string;
}

const liveKey = "pakshi/live";
const ownKey = "pakshi/key";

/** Only a deployment names a version, and each version checks its key itself. */
const namesVersion = (request: Request) =>
  request.headers.get(doorHeader) === "{}" && new URL(request.url).pathname.startsWith(deployPath);

/** In milliseconds. An object that starts again is there at once, or a moment later. */
const pausesBeforeAgain = [50, 250, 750];

/**
 * Whether an object started again in the middle of a request, as it does for new code and after a
 * rewind. Nobody knows how much of the request it had done.
 */
const wasCutOff = (error: Error) =>
  !("overloaded" in error && error.overloaded === true) &&
  (("durableObjectReset" in error && error.durableObjectReset === true) ||
    ("retryable" in error && error.retryable === true));

/** What the site's code asks for, without files. Most of it only reads, and the Runtime knows what. */
const isCall = ({ method, url, headers }: Request, { door }: Door) =>
  (door === "site" || door === "preview") &&
  method === "POST" &&
  new URL(url).pathname === "/call" &&
  headers.get("Content-Type") === "application/json";

/**
 * What staff ask, which can have a password in it. An upload comes as a form, and goes through as it
 * is. The object knows more ways to write these addresses. It refuses a password that came by one.
 */
const mayHavePassword = ({ method, url, headers }: Request, { door }: Door) =>
  door === undefined &&
  method === "POST" &&
  [staffSignInPath, staffCallPath].includes(new URL(url).pathname) &&
  !headers.get("Content-Type")?.startsWith("multipart/form-data");

/** The text of a short body, or `null` for a longer one, which can still be sent on as it is. */
async function readShort(request: Request, most: number) {
  const reader = request.clone().body?.getReader();
  if (!reader) return "";
  const parts: Uint8Array[] = [];
  let size = 0;
  for (let { done, value } = await reader.read(); !done; { done, value } = await reader.read()) {
    size += value?.byteLength ?? 0;
    if (size > most) {
      await reader.cancel();
      return null;
    }
    if (value) parts.push(value);
  }
  return new Blob(parts).text();
}

/** The object writes the line of each request that it answers, so this is for one that it didn't. */
function failed<Thrown>(request: Request, what: string, status: 500 | 503, thrown?: Thrown) {
  const id = requestIdOf(request);
  const why = thrown === undefined ? {} : problemOf(thrown);
  writeLine("error", { what, request: id, method: request.method, ...why });
  return answerBroken(request, id, status);
}

interface Sending {
  /** The text of a call, which can be sent more than once. */
  readonly body?: string;
  readonly isAgain?: boolean;
  /** What the Worker made of the passwords in it. */
  readonly madeKeys?: string;
}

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
    #send(request: Request, door: Door, { body, isAgain, madeKeys }: Sending = {}) {
      const headers = new Headers(request.headers);
      headers.set(doorHeader, JSON.stringify(door));
      if (isAgain) headers.set(againHeader, "1");
      else headers.delete(againHeader);
      if (madeKeys) headers.set(madeKeysHeader, madeKeys);
      else headers.delete(madeKeysHeader);
      const { OBJECT, LOCATION_HINT: locationHint } = this.env;
      return OBJECT.get(OBJECT.idFromName(siteObjectName), {
        ...(locationHint && { locationHint }),
      }).fetch(new Request(request, { headers, ...(body !== undefined && { body }) }));
    }

    /**
     * Asks the site's object, and asks again if it started again in the middle. That is safe for a
     * page or a file. A call that comes again is refused by the Runtime if it changes something. What
     * staff send comes again only with the keys that the object asked for, before it did anything.
     */
    async #ask(request: Request, door: Door) {
      if (mayHavePassword(request, door)) {
        const body = await readShort(request, mostWithPassword);
        // Nothing so long has a password in it, and the object asks who sends it before it reads it.
        if (body === null) return this.#send(request, door);
        return withMadeKeys((madeKeys) => this.#send(request, door, { body, madeKeys }));
      }
      const isLook = request.method === "GET" || request.method === "HEAD";
      if (!isLook && !isCall(request, door)) return this.#send(request, door);
      const sending = isLook ? {} : { body: await request.text() };
      for (let tries = 0; ; tries += 1)
        try {
          return await this.#send(request, door, { ...sending, isAgain: tries > 0 });
        } catch (error) {
          const pause = pausesBeforeAgain[tries];
          if (pause === undefined || !(error instanceof Error && wasCutOff(error))) throw error;
          await scheduler.wait(pause);
        }
    }

    override async fetch(request: Request) {
      const { props } = this.ctx;
      const { pathname } = new URL(request.url);
      const { FILES: bucket, IMAGES: images, STUDIO, SITE_ADDRESS: siteAddress } = this.env;
      if (props.door === undefined && request.method === "GET" && pathname.startsWith(studioAssets))
        return studioFile(STUDIO, { request, path: pathname, siteAddress });
      try {
        const answer = await this.#ask(request, props);
        // It has the salt of somebody's password in it. The object only asks whoever can answer, and
        // this holds also if it is wrong about that.
        if (answer.headers.has(wantedKeysHeader))
          return failed(
            request,
            "The site's object asked somebody for keys who can't make them",
            500,
          );
        return await withStoredBody({ bucket, images }, request, answer);
      } catch (error) {
        // Cloudflare can take some seconds until it starts the object of a new site.
        return failed(request, "The site's object gave no answer", 503, error);
      }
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

    get #key() {
      const saved = this.ctx.storage.kv.get<string>(ownKey);
      return saved ?? this.#makeKey();
    }

    #makeKey() {
      const key = newSecret();
      this.ctx.storage.kv.put(ownKey, key);
      return key;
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
          key: this.#key,
          renewKey: () => {
            this.#makeKey();
            this.#open.clear();
          },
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
