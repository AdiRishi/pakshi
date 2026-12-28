import { randomUUID } from "node:crypto";

import { companiesOf } from "@repo/definition";
import { findMissingSecrets, SecretName } from "@repo/deploy/shared";
import * as Effect from "effect/Effect";
import type * as Redacted from "effect/Redacted";
import * as Schema from "effect/Schema";

import { readObject, writeObject } from "./account/bucket.ts";
import * as Scripts from "./account/scripts.ts";
import { folderOf, readBuild } from "./builds/store.ts";
import { findOwnTags, refuseUsedName, scriptsOf } from "./deploy/look.ts";
import { uploadPlaceholder } from "./deploy/placeholder.ts";
import { holding } from "./lease.ts";
import { ProjectRefused } from "./outcome.ts";
import type { Project } from "./platform.ts";

/** The site gets the names in its definition's `secrets`, and the Runtime all others. */
export type SecretReader = "site" | "runtime";

/**
 * The site's candidate is always the last to change, because a deployment asks it which secrets
 * there are. So after a change that stopped halfway, nobody believes that the live script has a new
 * secret, or that nothing is left to delete.
 */
const holdersOf = (project: Project) =>
  Effect.map(scriptsOf(project), ({ site, siteCandidate, runtime }) => ({
    site: [site, siteCandidate],
    runtime: [runtime],
  }));

const changeKey = (project: Project) => `${folderOf(project)}runtime-secrets`;

/**
 * Lets the next `converge` start a new version of the Runtime, which tells the payment companies
 * about the change. This comes before the change itself: if that stops halfway, one deployment too
 * many does no harm, and one too few leaves a company with the old key.
 */
const noteChange = (project: Project) =>
  writeObject(changeKey(project), new TextEncoder().encode(randomUUID()));

/** Another text after each change of a secret of the Runtime. It says nothing about the secret. */
export const lastChange = (project: Project) =>
  Effect.map(readObject(changeKey(project)), (found) => new TextDecoder().decode(found?.bytes));

interface Given {
  readonly name: string;
  readonly value: Redacted.Redacted;
  readonly reader: SecretReader;
}

const checkName = ({ name }: Given) =>
  Schema.decodeEffect(SecretName)(name).pipe(
    Effect.mapError(
      ({ message }) => new ProjectRefused({ reason: `${name} can't be a secret. ${message}.` }),
    ),
  );

/** For whoever holds the project. */
const keep = Effect.fnUntraced(function* (project: Project, { name, value, reader }: Given) {
  if (reader === "runtime") yield* noteChange(project);
  for (const script of (yield* holdersOf(project))[reader]) {
    if ((yield* Scripts.findTags(script)) === null) yield* uploadPlaceholder(project, script);
    yield* Scripts.putSecret(script, name, value);
  }
});

/**
 * Keeps a secret, also before the first deployment. Its value is only in Cloudflare, which never
 * shows it. So every script that reads it gets it now, and each upload keeps it.
 */
export const setSecret = Effect.fn("setSecret")(function* (project: Project, given: Given) {
  yield* checkName(given);
  const set = Effect.gen(function* () {
    yield* refuseUsedName(project, yield* findOwnTags(project));
    yield* keep(project, given);
    return {};
  });
  return yield* holding(project, set);
});

export const listSecrets = Effect.fn("listSecrets")(function* (project: Project) {
  const scripts = yield* scriptsOf(project);
  const [site, runtime] = yield* Effect.all(
    [Scripts.listSecretNames(scripts.siteCandidate), Scripts.listSecretNames(scripts.runtime)],
    { concurrency: "unbounded" },
  );
  return { site, runtime };
});

const needsOf = Effect.fnUntraced(function* (
  project: Project,
  build: string,
  known: Effect.Success<ReturnType<typeof listSecrets>>,
) {
  const { definition } = yield* readBuild(project, build);
  const { required, payments } = findMissingSecrets(definition, known);
  return {
    missing: [
      ...required.map((name) => ({
        name,
        reader: definition.secrets.includes(name) ? ("site" as const) : ("runtime" as const),
        company: null,
      })),
      ...payments.flatMap(({ title, keys }) =>
        keys.map((name) => ({ name, reader: "runtime" as const, company: title })),
      ),
    ],
    companies: companiesOf(definition).flatMap(({ title, keys }) =>
      keys.every((key) => known.runtime.includes(key)) ? [title] : [],
    ),
  };
});

/**
 * The names of all secrets, and in `missing` those that a build needs as well. One without a
 * `company` keeps the build from going online. With one, only nobody can pay there yet. The money of
 * the site goes to the accounts at `companies`.
 */
export const describeSecrets = Effect.fn("describeSecrets")(function* (
  project: Project,
  build: string | null,
) {
  const known = yield* listSecrets(project);
  const needs =
    build === null ? { missing: [], companies: [] } : yield* needsOf(project, build, known);
  return { ...known, ...needs };
});

/**
 * Keeps what a build still needs, for somebody who approves it. Meanwhile somebody else can have saved
 * one of these, or deleted another. Then nothing is saved, and no value that is there is replaced.
 */
export const completeSecrets = Effect.fn("completeSecrets")(function* (
  project: Project,
  build: string,
  secrets: readonly Given[],
) {
  yield* Effect.forEach(secrets, checkName);
  const complete = Effect.gen(function* () {
    yield* refuseUsedName(project, yield* findOwnTags(project));
    const { missing } = yield* describeSecrets(project, build);
    const names = (all: readonly { readonly name: string }[]) =>
      all.map(({ name }) => name).join(", ");
    const settled = secrets.filter(
      (given) =>
        !missing.some(({ name, reader }) => name === given.name && reader === given.reader),
    );
    if (settled.length)
      return yield* new ProjectRefused({
        reason: `This build doesn't wait for ${names(settled)} any more. Somebody may have saved it meanwhile. Nothing was saved now.`,
      });
    const left = missing.filter(
      ({ name, company }) => company === null && !secrets.some((given) => given.name === name),
    );
    if (left.length)
      return yield* new ProjectRefused({
        reason: `This build now also needs ${names(left)}. Nothing was saved now.`,
      });
    yield* Effect.forEach(secrets, (given) => keep(project, given));
    return {};
  });
  return yield* holding(project, complete);
});

const deleteEverywhere = Effect.fnUntraced(function* (project: Project, name: string) {
  yield* findOwnTags(project);
  const known = yield* listSecrets(project);
  const holders = yield* holdersOf(project);
  const readers = (["site", "runtime"] as const).filter((reader) => known[reader].includes(name));
  for (const reader of readers) {
    if (reader === "runtime") yield* noteChange(project);
    for (const script of holders[reader]) yield* Scripts.deleteSecret(script, name);
  }
  return { readers };
});

/** The same code goes on without it. `readers` says who had it, and is empty if nobody did. */
export const deleteSecret = Effect.fn("deleteSecret")((project: Project, name: string) =>
  holding(project, deleteEverywhere(project, name)),
);
