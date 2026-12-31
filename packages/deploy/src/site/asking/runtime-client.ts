import { openAsBlob } from "node:fs";

import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as HttpBody from "effect/http/HttpBody";
import * as HttpClientError from "effect/http/HttpClientError";
import type { HttpClientResponse } from "effect/http/HttpClientResponse";
import * as Stream from "effect/Stream";

import type { FoundWorker } from "../finding/look.ts";
import {
  aboutRuntime,
  deploymentCalls,
  openDeploymentApi,
  openKey,
  orderHeaders,
  runtimeAsker,
  type RuntimeDoor,
} from "./ask-runtime.ts";
import { keepAsking, NotYet } from "./keep-asking.ts";

/** It is tried again from the start of the file. */
const brokenConnection = () => new NotYet({ last: "a connection that broke" });

/** Writes an answer into a file, which only gets its name once it is whole. */
const download = Effect.fnUntraced(function* (response: HttpClientResponse, path: string) {
  const fs = yield* FileSystem.FileSystem;
  const unfinished = `${path}.part`;
  if (response.status === 410) return false;
  if (response.status !== 200) return yield* new NotYet({ last: `HTTP ${response.status}` });
  yield* Stream.run(response.stream, fs.sink(unfinished, { mode: 0o600 })).pipe(
    Effect.catchTag("HttpClientError", () => Effect.fail(brokenConnection())),
  );
  yield* fs.rename(unfinished, path);
  return true;
});

/**
 * What a backup and a restore ask a Runtime for, with files on this computer. The records of a
 * backup don't come from here: Cloudflare copies the object's database itself.
 */
export function backupCalls<E, R>(door: RuntimeDoor<E, R>) {
  const asker = runtimeAsker(door);
  const { ask } = asker;
  return {
    about: aboutRuntime(asker),
    erased: ask("check erasures", ({ backup }) => backup.erased({ query: {} })),
    /** The files that the site's records name now. */
    listFiles: ask("list the site's files", ({ backup }) => backup.listFiles()),
    /** What the bucket has at these keys, including any recorded checksums. */
    knownFiles: (keys: readonly string[]) =>
      ask("look for the files", ({ backup }) => backup.knownFiles({ payload: keys })),
    /** Saves a file on this computer. `false` if the bucket doesn't have it. */
    readFile: (key: string, path: string) =>
      keepAsking(
        door.who,
        Effect.gen(function* () {
          const { backup } = yield* openDeploymentApi(door.url, yield* door.headers);
          const response = yield* backup
            .readFile({ query: { key }, responseMode: "response-only" })
            .pipe(Effect.mapError(brokenConnection));
          return yield* download(response, path);
        }),
      ),
    writeFile: ({ key, sha256 }: { key: string; sha256: string }, path: string) =>
      Effect.gen(function* () {
        // Node reads it while it sends it.
        const content = yield* Effect.promise(() => openAsBlob(path));
        return yield* ask(
          "save a file",
          ({ backup }) => backup.writeFile({ query: { key, sha256 } }),
          { body: HttpBody.raw(content) },
        );
      }),
  };
}
export type BackupCalls<E, R> = ReturnType<typeof backupCalls<E, R>>;
export type DatabaseCalls<E, R> = ReturnType<typeof databaseCalls<E, R>>;
export type RestoreSource = Effect.Success<DatabaseCalls<never, never>["restoreSource"]>;

/** What a restore and a rewind do with the site's database, which only its object can open. */
export function databaseCalls<E, R>(door: RuntimeDoor<E, R>) {
  const { ask } = runtimeAsker(door);
  return {
    restoreSource: ask("check erasures and access", ({ backup }) =>
      backup.erased({ query: { restore: "true" } }),
    ),
    /** Runs all statements as one transaction, and gives the rows of each. */
    askDatabase: (statements: readonly DatabaseStatement[]) =>
      ask("use the site's database", ({ database }) =>
        database.ask({
          payload: { batch: statements.map(({ sql, params = [] }) => ({ sql, params })) },
        }),
      ),
    /** The moment of a time, or `null` for one that the database has no history of. */
    momentAt: (at: Date) =>
      ask("find an earlier state of the database", ({ database }) =>
        database.momentAt({ query: { at: at.getTime() } }).pipe(
          Effect.map(({ bookmark }): string | null => bookmark),
          Effect.catchIf(
            (error) => HttpClientError.isHttpClientError(error) && error.response?.status === 410,
            () => Effect.succeed(null),
          ),
        ),
      ),
    /** The moment of now and its time in milliseconds, to come back to or to copy. */
    momentNow: ask("name the state of the database", ({ database }) => database.now()),
    /** `wayBack` is the state of today, unless that is where it goes. */
    goTo: (bookmark: string, wayBack: Moment | null) =>
      ask("take the database to another moment", ({ database }) =>
        database.goTo({ payload: { bookmark, wayBack } }),
      ),
  };
}

/** A state of the database, and when it was. */
export interface Moment {
  readonly bookmark: string;
  readonly at: number;
}

/** A statement for the site's database, with the values for its question marks. */
export interface DatabaseStatement {
  readonly sql: string;
  readonly params?: readonly (string | number | null)[];
}

/** Opens the deployment API of a site's Runtime in the owner's account. */
export const openRuntime = Effect.fnUntraced(function* (
  { url }: Pick<FoundWorker, "url">,
  bucket: string,
) {
  const key = yield* openKey(bucket);
  /** `version` is one that the site's object has. Without it, the one that visitors get answers. */
  const atVersion = (version?: string) => {
    const door = {
      who: version === undefined ? "Pakshi's Runtime" : "The new version of Pakshi's Runtime",
      url,
      headers: Effect.map(key, (current) => orderHeaders(current, version)),
    };
    return {
      ...deploymentCalls(runtimeAsker(door)),
      ...backupCalls(door),
      ...databaseCalls(door),
    };
  };
  return { ...atVersion(), atVersion };
});
export type RuntimeClient = ReturnType<Effect.Success<ReturnType<typeof openRuntime>>["atVersion"]>;

/** Activation records the Runtime a release runs with, even when a rollback uses newer modules. */
export function releaseStatus(status: Effect.Success<RuntimeClient["status"]>, release: number) {
  const version = status.releases.find((one) => one.release === release)?.version;
  return { release, version, active: status.live === release && version === status.runtimes.live };
}
