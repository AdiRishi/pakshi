import { isOwnSecret, SecretName } from "@repo/deploy/shared";
import * as Effect from "effect/Effect";
import type * as Redacted from "effect/Redacted";
import * as Schema from "effect/Schema";

import * as Scripts from "./account/scripts.ts";
import { claimName, lookAt, scriptsOf } from "./deploy/look.ts";
import { uploadPlaceholder } from "./deploy/placeholder.ts";
import { holding } from "./lease.ts";
import { Refused } from "./outcome.ts";
import type { Project } from "./platform.ts";

/** The site gets the names in its definition's `secrets`, and the Runtime all others. */
export type SecretReader = "site" | "runtime";

/** The candidate comes first, because a deployment asks it which secrets there are. */
const holdersOf = (project: Project) =>
  Effect.map(scriptsOf(project), ({ site, siteCandidate, runtime, runtimeCandidate }) => ({
    site: [siteCandidate, site],
    runtime: [runtimeCandidate, runtime],
  }));

/**
 * Keeps a secret, also before the first deployment. Its value is only in Cloudflare, which never
 * shows it. So the live script and its candidate both get it now, and each upload keeps it.
 */
export const setSecret = Effect.fn("setSecret")(function* (
  project: Project,
  {
    name,
    value,
    reader,
  }: {
    readonly name: string;
    readonly value: Redacted.Redacted;
    readonly reader: SecretReader;
  },
) {
  yield* Schema.decodeEffect(SecretName)(name).pipe(
    Effect.mapError(
      ({ message }) => new Refused({ reason: `${name} can't be a secret. ${message}.` }),
    ),
  );
  const set = Effect.gen(function* () {
    yield* claimName(project, yield* lookAt(project));
    for (const script of (yield* holdersOf(project))[reader]) {
      if ((yield* Scripts.findTags(script)) === null) yield* uploadPlaceholder(project, script);
      yield* Scripts.putSecret(script, name, value);
    }
    return {};
  });
  return yield* holding(project, set);
});

export const listSecrets = Effect.fn("listSecrets")(function* (project: Project) {
  const { siteCandidate, runtimeCandidate } = yield* scriptsOf(project);
  const [site, runtime] = yield* Effect.all(
    [Scripts.listSecretNames(siteCandidate), Scripts.listSecretNames(runtimeCandidate)],
    { concurrency: "unbounded" },
  );
  const own = (name: string) => !isOwnSecret(name);
  return { site: site.filter(own), runtime: runtime.filter(own) };
});

const deleteEverywhere = Effect.fnUntraced(function* (project: Project, name: string) {
  yield* lookAt(project);
  const known = yield* listSecrets(project);
  const holders = yield* holdersOf(project);
  let found = false;
  for (const reader of ["site", "runtime"] as const) {
    if (!known[reader].includes(name)) continue;
    found = true;
    // The candidate goes last, because it says that there is something to delete.
    for (const script of holders[reader].toReversed()) yield* Scripts.deleteSecret(script, name);
  }
  return { found };
});

/** The same code goes on without it. `found` is `false` if there was no such secret. */
export const deleteSecret = Effect.fn("deleteSecret")((project: Project, name: string) =>
  holding(project, deleteEverywhere(project, name)),
);
