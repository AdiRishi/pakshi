import { isOwnSecret } from "@repo/deploy/shared";
import * as Effect from "effect/Effect";
import type * as Redacted from "effect/Redacted";

import { findTags, listSecretNames, putSecret } from "./account/scripts.ts";
import { checkOwner, scriptsOf } from "./deploy/look.ts";
import { uploadPlaceholder } from "./deploy/placeholder.ts";
import type { Project } from "./platform.ts";
import { Refused } from "./refused.ts";

/** The site gets the names in its definition's `secrets`, and the Runtime all others. */
export type SecretReader = "site" | "runtime";

const holdersOf = (project: Project, reader: SecretReader) =>
  Effect.map(scriptsOf(project), ({ site, siteCandidate, runtime, runtimeCandidate }) =>
    reader === "site" ? [siteCandidate, site] : [runtimeCandidate, runtime],
  );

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
  if (isOwnSecret(name) || name.startsWith("PAKSHI_"))
    return yield* new Refused({ reason: `Pakshi sets ${name} itself. Choose another name.` });
  yield* checkOwner(project);
  for (const script of yield* holdersOf(project, reader)) {
    if ((yield* findTags(script)) === null) yield* uploadPlaceholder(project, script);
    yield* putSecret(script, name, value);
  }
});

export const listSecrets = Effect.fn("listSecrets")(function* (project: Project) {
  const { siteCandidate, runtimeCandidate } = yield* scriptsOf(project);
  const [site, runtime] = yield* Effect.all(
    [listSecretNames(siteCandidate), listSecretNames(runtimeCandidate)],
    { concurrency: "unbounded" },
  );
  const own = (name: string) => !isOwnSecret(name);
  return { site: site.filter(own), runtime: runtime.filter(own) };
});
