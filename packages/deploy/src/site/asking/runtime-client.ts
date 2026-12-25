import { openAsBlob } from "node:fs";

import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as HttpBody from "effect/http/HttpBody";
import type { HttpClientResponse } from "effect/http/HttpClientResponse";
import * as Stream from "effect/Stream";

import { type Version, versionHeader } from "../../cloudflare/workers.ts";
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

/** What a backup and a restore ask a Runtime for, with files on this computer. */
export function backupCalls<E, R>(door: RuntimeDoor<E, R>) {
  const asker = runtimeAsker(door);
  const { ask } = asker;
  return {
    about: aboutRuntime(asker),
    /** The keys of these files that the bucket has. */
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
    writeFile: (key: string, path: string) =>
      Effect.gen(function* () {
        // Node reads it while it sends it.
        const content = yield* Effect.promise(() => openAsBlob(path));
        yield* ask("save a file", ({ backup }) => backup.writeFile({ query: { key } }), {
          body: HttpBody.raw(content),
        });
      }),
  };
}
export type BackupCalls<E, R> = ReturnType<typeof backupCalls<E, R>>;

/** Opens the deployment API of a site's Runtime in the owner's account. */
export const openRuntime = Effect.fnUntraced(function* (
  { name, url }: Pick<FoundWorker, "name" | "url">,
  database: string,
) {
  const key = yield* openKey(database);
  /** `live` is false for a version that has no visitors yet. */
  return ({ id }: Version, { live }: { readonly live: boolean } = { live: true }) => {
    const door = {
      who: live ? "Pakshi's Runtime" : "The new version of Pakshi's Runtime",
      url,
      headers: Effect.map(key, (current) => ({
        ...orderHeaders(current, id),
        ...(!live && versionHeader(name, id)),
      })),
    };
    return { ...deploymentCalls(runtimeAsker(door)), ...backupCalls(door) };
  };
});
export type OpenRuntime = Effect.Success<ReturnType<typeof openRuntime>>;
export type RuntimeClient = ReturnType<OpenRuntime>;
