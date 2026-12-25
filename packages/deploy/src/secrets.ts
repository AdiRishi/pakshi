import * as Effect from "effect/Effect";
import type * as Redacted from "effect/Redacted";
import * as Schema from "effect/Schema";

import { deployVersion } from "./cloudflare/workers.ts";
import { type ClaimedWorker, claimWorkers } from "./site/claim.ts";
import { copyVersion, secretNames } from "./site/copy-version.ts";
import { writeLabel } from "./site/label.ts";
import { checkOwner, lookAtSite } from "./site/look.ts";
import { runtimeClient, tokenBinding } from "./site/runtime-client.ts";
import { newToken, ownBindings, sharedSecret } from "./site/runtime-version.ts";

export const SecretName = Schema.String.check(
  Schema.isPattern(/^[A-Z][A-Z0-9_]*$/u, {
    message: "Use capital letters, numbers and underscores, such as STRIPE_SECRET_KEY",
  }),
  Schema.makeFilter((name) =>
    ownBindings.includes(name) || name.startsWith("PAKSHI_") ? "Pakshi sets this one itself" : true,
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
    change: new Map([
      [name, value && { type: "secret_text", name, text: value }],
      ...(live.bindings?.some((binding) => binding.name === tokenBinding)
        ? [[tokenBinding, newToken()] as const]
        : []),
    ]),
    tag: label ? writeLabel({ ...label, secrets: label.secrets + 1 }) : "placeholder",
  });
  yield* deployVersion(worker.name, version.id);
  return version;
});

/** Changes a setting of the Runtime, and waits until the Runtime works with it. */
const changeRuntimeSecret = Effect.fnUntraced(function* (
  runtime: ClaimedWorker,
  name: string,
  value: Redacted.Redacted | null,
) {
  const version = yield* changeSecret(runtime, name, value);
  if (runtime.label) yield* runtimeClient(runtime, version, true).status;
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
  const workers = yield* claimWorkers(yield* openWorkers(site));
  const reader = secretsOfSite.includes(secret.name) ? "site" : "runtime";
  if (reader === "site") yield* changeSecret(workers.site, secret.name, secret.value);
  else yield* changeRuntimeSecret(workers.runtime, secret.name, secret.value);
  return { reader } as const;
});

const hasSecret = (worker: { readonly live: ClaimedWorker["live"] | null } | null, name: string) =>
  !!worker?.live && secretNames(worker.live).includes(name);

export const listSecrets = Effect.fn("listSecrets")(function* (site: string) {
  const found = yield* openWorkers(site);
  const namesIn = (worker: typeof found.site) =>
    worker?.live ? secretNames(worker.live).filter((name) => name !== sharedSecret) : [];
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
  if (inRuntime) yield* changeRuntimeSecret(workers.runtime, secret, null);
  return true;
});
