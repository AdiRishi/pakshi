import * as Effect from "effect/Effect";
import type * as Redacted from "effect/Redacted";

import { openRuntime } from "./site/asking/runtime-client.ts";
import { type ClaimedWorker, claimWorkers } from "./site/finding/claim.ts";
import {
  checkOwner,
  findRuntime,
  type FoundWorker,
  lookAtSite,
  refuseOwnTool,
} from "./site/finding/look.ts";
import { copyVersion, secretNames } from "./site/versions/copy-version.ts";
import { writeLabel } from "./site/versions/label.ts";
import { replaceLive } from "./site/versions/replace-live.ts";

/** `null` takes the secret away. The same code goes on with it, so nothing has to be deployed. */
const changeSecret = Effect.fn("changeSecret")(function* (
  worker: ClaimedWorker,
  name: string,
  value: Redacted.Redacted | null,
) {
  const { live, label } = worker;
  const version = yield* copyVersion(worker.name, live, {
    secretsOf: live,
    change: new Map([[name, value && { type: "secret_text", name, text: value }]]),
    tag: label ? writeLabel({ ...label, secrets: label.secrets + 1 }) : "placeholder",
  });
  yield* replaceLive(worker, version);
  return version;
});

/**
 * Changes a setting of the Runtime, and waits until the Runtime works with it. Making the same release
 * live again connects whoever the setting is for, so that nobody has to deploy for a key.
 */
const changeRuntimeSecret = Effect.fnUntraced(function* (
  { site, runtime }: { readonly site: FoundWorker | null; readonly runtime: ClaimedWorker },
  name: string,
  value: Redacted.Redacted | null,
  bucket: string | null,
) {
  const version = yield* changeSecret(runtime, name, value);
  if (!runtime.label || bucket === null) return;
  const live = yield* openRuntime(runtime, bucket);
  yield* live.runs(version);
  // A private restore already reports the release that was live on the source.
  if (site?.label?.release !== undefined) yield* live.activateAgain;
});

const openWorkers = Effect.fnUntraced(function* (name: string) {
  const found = yield* lookAtSite(name);
  yield* refuseOwnTool(found);
  yield* checkOwner(found);
  return found;
});

/**
 * Keeps a secret, also before the first deployment. Only the names that the site's definition has
 * go to the site. Pakshi keeps the others, such as the key of a payment provider.
 */
export const setSecret = Effect.fn("setSecret")(function* (
  site: string,
  secret: { readonly name: string; readonly value: Redacted.Redacted },
  secretsOfSite: readonly string[],
) {
  const found = yield* openWorkers(site);
  const workers = yield* claimWorkers(found);
  const reader = secretsOfSite.includes(secret.name) ? "site" : "runtime";
  if (reader === "site") yield* changeSecret(workers.site, secret.name, secret.value);
  else yield* changeRuntimeSecret(workers, secret.name, secret.value, found.bucket);
  return { reader } as const;
});

const hasSecret = (worker: FoundWorker | null, name: string): worker is ClaimedWorker =>
  !!worker?.live && secretNames(worker.live).includes(name);

export const listSecrets = Effect.fn("listSecrets")(function* (site: string) {
  const found = yield* openWorkers(site);
  const namesIn = (worker: typeof found.site) => (worker?.live ? secretNames(worker.live) : []);
  return { site: namesIn(found.site), runtime: namesIn(found.runtime) };
});

/** Gives the live site another key for what it signs itself. Everybody has to sign in again. */
export const renewKey = Effect.fn("renewKey")(function* (name: string) {
  const { runtime, bucket } = yield* findRuntime(name);
  yield* (yield* openRuntime(runtime, bucket)).renewKey({ duringRewind: false });
});

/** `false` if there was no such secret. Only changes the Workers that have it, and never makes one. */
export const deleteSecret = Effect.fn("deleteSecret")(function* (name: string, secret: string) {
  const found = yield* openWorkers(name);
  const { site, runtime } = found;
  const inSite = hasSecret(site, secret);
  const inRuntime = hasSecret(runtime, secret);
  if (!inSite && !inRuntime) return false;
  if (inSite) yield* changeSecret(site, secret, null);
  if (inRuntime) yield* changeRuntimeSecret({ site, runtime }, secret, null, found.bucket);
  return true;
});
