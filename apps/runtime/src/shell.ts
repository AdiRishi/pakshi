import type {
  DurableObjectLocationHint,
  DurableObjectNamespace,
  DurableObjectState,
  Fetcher,
  ImagesBinding,
  R2Bucket,
} from "@cloudflare/workers-types";
import {
  type BackupAction,
  type Night,
  activatePath,
  deployPath,
  siteObjectName,
  staffCallPath,
  staffSignInPath,
  studioAssets,
  studioOriginPath,
  versionHeaderName,
} from "@repo/definition/hosting";
import { createRewinding, rewindingTable } from "@repo/definition/hosting";
import { newSecret } from "@repo/definition/values";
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
import * as Data from "effect/Data";

import { sendBackup } from "./backup/workflow.ts";
import { againHeader, doorHeader, type Door } from "./door.ts";
import { type SearchBindings, withSearchUsage } from "./search-usage.ts";
import { staffScopeNeeded, staffScopeRequired } from "./staff-scope.ts";
import { studioFile } from "./studio-files.ts";

/*
 * The part of the Runtime Worker that stays when Pakshi's version changes. The Worker itself only
 * passes requests on, and sends the files that need no decision. The site's object owns the
 * database, and holds the versions of the Runtime that the script has, each a module of it. One
 * row says which of them is live, and another which one each release has. So a new version can make its
 * tables and be tested on the site's real data with the new site, while the other one goes on.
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
 * and for the headers that name a stored file, that say that a question comes a second time, and that
 * ask for the keys of passwords.
 */
export interface Host<Bound> {
  /** The object's database. */
  readonly storage: DurableObjectState["storage"];
  /** Keeps the object awake for work that goes on after an answer. */
  readonly waitUntil: (work: Promise<unknown>) => void;
  /**
   * Takes the database to another moment, once this answer has left. `wayBack` names the state of
   * today if the other one is earlier, and the object is closed with it before it answers anybody.
   */
  readonly goTo: (moment: {
    readonly bookmark: string;
    readonly wayBack: { readonly bookmark: string; readonly at: number } | null;
  }) => Promise<void>;
  /** Calls the live Runtime's `wake` then or earlier, also if nobody asks anything until then. */
  readonly wakeAt: (time: number) => void;
  /**
   * Signs what lasts, such as sessions and the addresses of private files. The object makes it once,
   * and nobody else ever has it. It isn't in a backup.
   */
  readonly key: string;
  /** Makes another key. The next request already gets a Runtime with it. */
  readonly renewKey: () => void;
  /**
   * Whether the object has found out if its database went to another moment. Before that, nobody may
   * read the records or change them.
   */
  readonly knowsItself: () => Promise<boolean>;
  /** Whether the site does nothing by itself, as on Pakshi Cloud while it is offline. */
  readonly resting: { readonly get: () => boolean; readonly set: (isResting: boolean) => void };
  readonly env: Bound;
  /** Pakshi's version with a hash of this Runtime's files. */
  readonly version: string;
  readonly versions: {
    /** Only a shell that checks each version before dispatch provides this. */
    readonly staffScope?: {
      readonly required: () => boolean;
      /** Only enforcing versions receive this check for outstanding work in older modules. */
      readonly drained?: () => boolean;
      readonly capable: (version: string) => Promise<boolean>;
    };
    /** All that the script has. */
    readonly all: readonly string[];
    /** The one that visitors get. */
    readonly live: () => string;
    readonly switchTo: (version: string) => void;
    /** The version of a release, or `null` if the script doesn't have it any more. */
    readonly versionOf: (release: number) => string | null;
    /** Gives this version to a release, because it has prepared it. `known` are all that Pakshi keeps. */
    readonly prepare: (release: number, known: readonly number[]) => void;
    /** Makes this version the live one, together with the release that runs with it. */
    readonly activate: (release: number) => void;
  };
}

interface Runtime {
  readonly backup?: (night: Night, action: BackupAction) => Promise<number>;
  readonly fetch: (request: Request) => Promise<Response>;
  /** Does what is due, and says when to come again, or `Infinity`. */
  readonly wake: () => Promise<number>;
}

/** What the module of a version exports. */
interface RuntimeModule<Bound> {
  readonly enforcesStaffScope?: boolean;
  readonly open: (host: Host<Bound>) => Runtime | Promise<Runtime>;
}

/** The versions by name. The first is live until a row says otherwise. */
export interface Versions<Bound> {
  readonly [version: string]: () => Promise<RuntimeModule<Bound>>;
}

interface ShellBound extends SearchBindings {
  readonly FOLLOWS_SITE?: string;
  /** The site's object. */
  readonly OBJECT: DurableObjectNamespace;
  /** Where Cloudflare should make the object. It only counts for the first request to it. */
  readonly LOCATION_HINT?: DurableObjectLocationHint;
  /**
   * The site's bucket. The object says which file an answer is, and the Worker sends it. The object
   * leaves a note for itself there before it goes back in time.
   */
  readonly FILES: R2Bucket;
  /** Makes the smaller copies of photos. */
  readonly IMAGES: ImagesBinding;
  /** Studio's files. */
  readonly ASSETS?: Fetcher;
  /** Only the local development server supplies a stream of build changes. */
  readonly STUDIO_CHANGES?: Fetcher;
  readonly SITE_ADDRESS: string;
  readonly STUDIO_ADDRESS: string;
}

const aSecond = 1000;
const aMinute = 60_000;
/** Together ten minutes, and Cloudflare lets an alarm work for fifteen. */
const [mostTries, pauseBetweenTries] = [60, 10_000];
/** How long the bucket may take to give the note. */
const patience = 5_000;

const liveKey = "pakshi/live";
const releasesKey = "pakshi/releases";
const ownKey = "pakshi/key";
const restingKey = "pakshi/resting";
const sessionKey = "pakshi/session";
const noteKey = "pakshi/note";
/** In the site's bucket. The step back takes away whatever the database would know of it. */
const noteFile = "pakshi/rewind.json";

/** A release, and its version of the Runtime. */
interface Listed {
  readonly release: number;
  readonly version: string;
}
/**
 * Each release has one version of the Runtime: the one that prepared it and, once it is live, the one
 * that it runs with. Whoever comes with a release gets its version, whether that release is only
 * tested, is live, or was live until a moment ago and some of Cloudflare's servers still have it.
 * Studio, jobs and everybody who comes without a release get the version of the live one.
 *
 * Only the object looks up which version that is, in `#versionFor`. An order to make a release live
 * comes with a release too, so it reaches that same version, and what a deployment or a rollback has
 * tested is what goes live. If the script doesn't have a version any more, its releases get the live
 * one. That is as long remembered as Pakshi knows the release.
 */
interface Releases {
  readonly listed: readonly Listed[];
  /** What a release gets that isn't listed: the version that was live before there was a list. */
  readonly others: string;
}
/** What the object leaves for itself before its database goes to another moment. */
interface Note {
  readonly id: string;
  readonly wayBack: { readonly bookmark: string; readonly at: number } | null;
}

/**
 * When an alarm can ring for something that is due at a time. A row can say that it is due since ever,
 * and Cloudflare refuses the time 0. An alarm for the very millisecond in which another one rings gets
 * lost, and one that always came at once would never let the object rest.
 */
const soonest = (time: number) => Math.max(time, Date.now() + aSecond);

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

class IncompatibleRuntime extends Data.TaggedError("IncompatibleRuntime")<{
  readonly message: string;
}> {}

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
    backup(night: Night, action: BackupAction) {
      if (!("backup" in this.ctx.props && this.ctx.props.backup === true))
        throw new Error("Only the hosting Worker can start a backup.");
      return sendBackup(this.env, night, action);
    }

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
      const { FILES: bucket, IMAGES: images, ASSETS, SITE_ADDRESS: siteAddress } = this.env;
      if (
        props.door === undefined &&
        request.method === "GET" &&
        pathname === "/simulation/changes" &&
        this.env.STUDIO_CHANGES
      )
        return this.env.STUDIO_CHANGES.fetch(request);
      if (props.door !== undefined && pathname === studioOriginPath)
        return new Response(new URL(this.env.STUDIO_ADDRESS).origin);
      if (props.door === undefined && request.method === "GET" && pathname.startsWith(studioAssets))
        return studioFile(ASSETS, { request, path: pathname, siteAddress });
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
        return await withStoredBody({ bucket, images, ctx: this.ctx }, request, answer);
      } catch (error) {
        // Cloudflare can take some seconds until it starts the object of a new site.
        return failed(request, "The site's object gave no answer", 503, error);
      }
    }
  }

  /** The site's object: its database, and the Runtime that runs beside it. */
  class SiteObject extends DurableObject<Bound> {
    // A follower ships one module. Every definition follows it across Worker replacements.
    readonly #followsSite = this.env.FOLLOWS_SITE && all.length === 1;
    readonly #requiresStaffScope = staffScopeRequired(this.ctx.storage);
    readonly #modules = new Map<string, RuntimeModule<Bound>>();
    readonly #open = new Map<string, Promise<Runtime>>();
    #live: string | undefined;
    #olderWork = 0;
    /** What somebody asked for, and no alarm has rung for yet. */
    #wakesAt = Infinity;
    /** Whether the bucket has said what the object left there for itself. */
    #hasNote = false;
    #reading: Promise<void> | undefined;

    constructor(...given: ConstructorParameters<typeof DurableObject<Bound>>) {
      super(...given);
      this.ctx.waitUntil(this.ctx.blockConcurrencyWhile(() => this.#readNote()));
    }

    /**
     * Finds out whether the database went to another moment, before anybody gets an answer. The first
     * part of a bookmark changes with each such step, and also when the object is stopped for another
     * reason, but not when it only rested. So it says when to look for the note. Without it, the
     * site would answer with records that don't fit it, and would do once more what was done since.
     *
     * While the bucket doesn't answer, nobody gets the records, and no command can end a rewind.
     */
    async #readNote() {
      try {
        await this.#comeToLife();
        this.#hasNote = true;
      } catch (error) {
        const problem = error instanceof Error ? problemOf(error) : {};
        writeLine("error", {
          what: "The site's object can't read its note",
          request: null,
          ...problem,
        });
      }
    }

    /** Asks the bucket again if it didn't answer before. All who wait share one question. */
    async #knowsItself() {
      if (!this.#hasNote)
        await (this.#reading ??= this.#readNote().finally(() => {
          this.#reading = undefined;
        }));
      return this.#hasNote;
    }

    async #comeToLife() {
      const { storage } = this.ctx;
      const alarm = await storage.getAlarm();
      if (alarm !== null) this.#wakesAt = alarm;
      const [session = ""] = (await storage.getCurrentBookmark()).split("-");
      if (storage.kv.get<string>(sessionKey) === session) return;
      const file = await Promise.race([
        this.env.FILES.get(noteFile),
        scheduler.wait(patience).then(() => Promise.reject(new Error("The bucket is silent."))),
      ]);
      // SAFETY: only `goTo` below writes it.
      const note = file && ((await file.json()) as Note);
      if (note && storage.kv.get<string>(noteKey) !== note.id) {
        const { wayBack } = note;
        if (wayBack) {
          storage.sql.exec(`DROP TABLE IF EXISTS ${rewindingTable}`);
          storage.sql.exec(createRewinding);
          storage.sql.exec(
            `INSERT INTO ${rewindingTable} VALUES (?, ?)`,
            wayBack.bookmark,
            wayBack.at,
          );
        }
        // Only a site that is online goes to another moment, whatever it was then.
        storage.kv.delete(restingKey);
        storage.kv.put(noteKey, note.id);
      }
      storage.kv.put(sessionKey, session);
      // The alarm of the other moment came back with the database, and Cloudflare never rings it.
      if (alarm !== null) await storage.setAlarm(soonest(alarm));
    }

    /**
     * An alarm that rings too early does no harm. One that should have rung long ago never will, so it
     * counts for nothing.
     */
    #wakeAt(time: number) {
      const isComing = this.#wakesAt > Date.now() - aMinute;
      const at = soonest(time);
      if (time === Infinity || (isComing && this.#wakesAt <= at)) return;
      this.#wakesAt = at;
      this.ctx.waitUntil(this.ctx.storage.setAlarm(at));
    }

    async #goTo({ bookmark, wayBack }: { bookmark: string; wayBack: Note["wayBack"] }) {
      const note: Note = { id: crypto.randomUUID(), wayBack };
      await this.env.FILES.put(noteFile, JSON.stringify(note));
      await this.ctx.storage.onNextSessionRestoreBookmark(bookmark);
      this.ctx.waitUntil(
        scheduler.wait(0).then(() => this.ctx.abort("The site's database went to another moment.")),
      );
    }

    /**
     * Never fails, because Cloudflare gives up after some times and then the site would sleep for ever.
     * Before anything else, it asks to be called again in a minute. Only work that went well takes that
     * back.
     */
    override async alarm() {
      const { storage } = this.ctx;
      this.#wakesAt = Infinity;
      await this.#comeAgain();
      try {
        if (!(await this.#knowsItself())) return;
        const next = await this.#use(this.#liveVersion, (runtime) => runtime.wake());
        // Somebody can have asked for an earlier time meanwhile.
        this.#wakesAt = Math.min(this.#wakesAt, next);
        if (this.#wakesAt === Infinity) await storage.deleteAlarm();
        else await storage.setAlarm((this.#wakesAt = soonest(this.#wakesAt)));
      } catch (error) {
        const problem = error instanceof Error ? problemOf(error) : {};
        writeLine("error", {
          what: "The site's work for later stopped",
          request: null,
          ...problem,
        });
      }
    }

    /** A database that doesn't answer now may do so in some seconds. */
    async #comeAgain() {
      for (let tries = 0; ; tries += 1)
        try {
          return await this.ctx.storage.setAlarm(Date.now() + aMinute);
        } catch (error) {
          if (tries === mostTries) throw error;
          await scheduler.wait(pauseBetweenTries);
        }
    }

    /** A row that names a version which this script doesn't have counts for nothing. */
    get #liveVersion() {
      if (this.#live === undefined) {
        const saved = this.ctx.storage.kv.get<string>(liveKey);
        this.#live = saved !== undefined && Object.hasOwn(versions, saved) ? saved : first;
      }
      return this.#live;
    }

    get #releases(): Releases {
      const saved = this.ctx.storage.kv.get<Releases>(releasesKey);
      return saved ?? { listed: [], others: this.#liveVersion };
    }

    /** Lists this version for a release, and says which of the others stay in the list. */
    #list(release: number, version: string, isKnown: (release: number) => boolean) {
      if (this.#followsSite) return;
      const { listed, others } = this.#releases;
      const before = listed.filter((one) => one.release !== release && isKnown(one.release));
      const next: Releases = { listed: [{ release, version }, ...before], others };
      this.ctx.storage.kv.put(releasesKey, next);
    }

    /** See `Releases`. */
    #versionFor(release: number) {
      if (this.#followsSite) return first;
      const { listed, others } = this.#releases;
      const own = listed.find((one) => one.release === release)?.version ?? others;
      return Object.hasOwn(versions, own) ? own : null;
    }

    async #activation(request: Request) {
      if (new URL(request.url).pathname !== activatePath) return undefined;
      // The Runtime reads it again, and asks who sends it.
      try {
        const asked: { readonly release?: number } = JSON.parse(await request.clone().text());
        return typeof asked.release === "number" ? asked.release : undefined;
      } catch {
        return undefined;
      }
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

    #switchTo(version: string) {
      this.ctx.storage.kv.put(liveKey, version);
      // A later check in the same storage transaction can still undo the switch.
      this.#live = undefined;
    }

    async #module(version: string) {
      const known = this.#modules.get(version);
      if (known) return known;
      const load = versions[version];
      if (!load) throw new Error("This Runtime has no such version.");
      const module = await load();
      this.#modules.set(version, module);
      return module;
    }

    #checkVersion(version: string, release?: number) {
      if (this.#modules.get(version)?.enforcesStaffScope === true) {
        if (release === undefined) return;
        const pinned = this.#versionFor(release);
        if (pinned !== null && this.#modules.get(pinned)?.enforcesStaffScope === true) return;
      }
      if (this.#requiresStaffScope(release))
        throw new IncompatibleRuntime({ message: staffScopeNeeded });
    }

    async #use<A>(version: string, run: (runtime: Runtime) => Promise<A>, release?: number) {
      const module = this.#modules.get(version) ?? (await this.#module(version));
      return this.#track(version, async () => {
        let opened = this.#open.get(version);
        if (!opened) {
          this.#checkVersion(version, release);
          opened = Promise.resolve(module.open(this.#host(version)));
          this.#open.set(version, opened);
        }
        const runtime = await opened;
        this.#checkVersion(version, release);
        return run(runtime);
      });
    }

    async #track<A>(version: string, work: () => Promise<A>) {
      if (this.#modules.get(version)?.enforcesStaffScope === true) return work();
      this.#olderWork++;
      try {
        return await work();
      } finally {
        this.#olderWork--;
      }
    }

    #host(version: string): Host<Bound> {
      return {
        storage: this.ctx.storage,
        waitUntil: (work) => this.ctx.waitUntil(this.#track(version, () => work)),
        goTo: (moment) => this.#goTo(moment),
        wakeAt: (time) => this.#wakeAt(time),
        knowsItself: () => this.#knowsItself(),
        key: this.#key,
        renewKey: () => {
          this.#makeKey();
          this.#open.clear();
        },
        resting: {
          get: () => this.ctx.storage.kv.get<boolean>(restingKey) ?? false,
          set: (isResting) => this.ctx.storage.kv.put(restingKey, isResting),
        },
        env: withSearchUsage(this.env, this.ctx.storage.sql),
        version,
        versions: {
          all,
          staffScope: {
            required: this.#requiresStaffScope,
            ...(this.#modules.get(version)?.enforcesStaffScope === true && {
              drained: () => this.#olderWork === 0,
            }),
            capable: async (name) =>
              all.includes(name) && (await this.#module(name)).enforcesStaffScope === true,
          },
          live: () => this.#liveVersion,
          // A rewind says it, whose releases were never listed or are from another time.
          switchTo: (wanted) => {
            this.#checkVersion(wanted);
            this.#switchTo(wanted);
            this.ctx.storage.kv.put(releasesKey, {
              listed: [],
              others: wanted,
            } satisfies Releases);
          },
          versionOf: (release) => this.#versionFor(release),
          prepare: (release, known) =>
            this.#list(release, version, (other) => known.includes(other)),
          activate: (release) => {
            this.#checkVersion(version, release);
            this.#list(release, version, () => true);
            this.#switchTo(version);
          },
        },
      };
    }

    async backup(night: Night, action: BackupAction) {
      if (!(await this.#knowsItself())) throw new Error("The site is not ready.");
      return this.#use(this.#liveVersion, ({ backup }) => {
        if (!backup) throw new Error("The live Runtime cannot make a backup.");
        return backup(night, action);
      });
    }

    override async fetch(request: Request) {
      const named = namesVersion(request) ? request.headers.get(versionHeaderName) : null;
      const door: Door = JSON.parse(request.headers.get(doorHeader) ?? "{}");
      const release = door.door === undefined ? await this.#activation(request) : door.release;
      const own = release === undefined ? null : this.#versionFor(release);
      // A preview uses the live Runtime but must still check its release's version.
      const version = named ?? (door.door === "preview" ? null : own) ?? this.#liveVersion;
      // Anybody can send the header, and an object has more names than its versions.
      if (!Object.hasOwn(versions, version))
        return new Response("This Runtime has no such version.", { status: 404 });
      try {
        if (own !== null && own !== version && this.#requiresStaffScope(release))
          await this.#module(own);
        return await this.#use(version, (runtime) => runtime.fetch(request), release);
      } catch (error) {
        if (error instanceof Error && wasCutOff(error)) throw error;
        if (!(error instanceof IncompatibleRuntime))
          return failed(request, "The site's object couldn't run this Runtime", 500, error);
        return namesVersion(request)
          ? Response.json({ refused: error.message }, { status: 422 })
          : new Response("The site is unavailable.", { status: 503 });
      }
    }
  }

  return { Entrance, SiteObject };
}
