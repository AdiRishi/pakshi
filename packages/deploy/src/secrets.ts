import * as Effect from "effect/Effect";
import type * as Redacted from "effect/Redacted";
import * as Schema from "effect/Schema";

import { type ClaimedWorker, claimWorkers } from "./site/claim.ts";
import { copyVersion, secretNames } from "./site/copy-version.ts";
import { writeLabel } from "./site/label.ts";
import { checkOwner, lookAtSite } from "./site/look.ts";
import { replaceLive } from "./site/replace-live.ts";
import { openRuntime } from "./site/runtime-client.ts";
import { isOwnSecret } from "./site/runtime-version.ts";

export const SecretName = Schema.String.check(
  Schema.isPattern(/^[A-Z][A-Z0-9_]*$/u, {
    message: "Use capital letters, numbers and underscores, such as STRIPE_SECRET_KEY",
  }),
  Schema.makeFilter((name) =>
    isOwnSecret(name) || name.startsWith("PAKSHI_") ? "Pakshi sets this one itself" : true,
  ),
);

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
  runtime: ClaimedWorker,
  name: string,
  value: Redacted.Redacted | null,
  database: string | null,
) {
  const version = yield* changeSecret(runtime, name, value);
  // Before the first deployment there is only a placeholder, which has nothing to say.
  if (!runtime.label || database === null) return;
  const client = (yield* openRuntime(runtime, database))(version);
  const { live } = yield* client.status;
  if (live !== null) yield* client.activate(live);
});

const openWorkers = Effect.fnUntraced(function* (name: string) {
  const found = yield* lookAtSite(name);
  yield* checkOwner(found);
  return found;
});

/**
 * Keeps a secret, also before the first deployment. Only the names that the site's definition has
 * go to the site. Its code never gets the others, such as the key of a payment provider.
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
  else yield* changeRuntimeSecret(workers.runtime, secret.name, secret.value, found.database);
  return { reader } as const;
});

const hasSecret = (worker: { readonly live: ClaimedWorker["live"] | null } | null, name: string) =>
  !!worker?.live && secretNames(worker.live).includes(name);

export const listSecrets = Effect.fn("listSecrets")(function* (site: string) {
  const found = yield* openWorkers(site);
  const namesIn = (worker: typeof found.site) =>
    worker?.live ? secretNames(worker.live).filter((name) => !isOwnSecret(name)) : [];
  return { site: namesIn(found.site), runtime: namesIn(found.runtime) };
});

/** `false` if there was no such secret. */
export const deleteSecret = Effect.fn("deleteSecret")(function* (name: string, secret: string) {
  const found = yield* openWorkers(name);
  const { site, runtime } = found;
  const inSite = hasSecret(site, secret);
  const inRuntime = hasSecret(runtime, secret);
  if (!inSite && !inRuntime) return false;
  const workers = yield* claimWorkers(found);
  if (inSite) yield* changeSecret(workers.site, secret, null);
  if (inRuntime) yield* changeRuntimeSecret(workers.runtime, secret, null, found.database);
  return true;
});
