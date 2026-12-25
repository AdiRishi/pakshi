import { randomBytes, randomUUID } from "node:crypto";

import { entrypoints, previewName } from "@repo/cloud-edge/names";
import { type BuildManifest, openPage, siteBindings, testRelease } from "@repo/deploy/shared";
import * as Effect from "effect/Effect";
import * as Redacted from "effect/Redacted";
import * as Schema from "effect/Schema";

import { deleteObject, readObject, writeObject } from "../account/bucket.ts";
import { deleteScript, uploadScript } from "../account/scripts.ts";
import { readRuntime } from "../builds/runtimes.ts";
import { folderOf, readBuild } from "../builds/store.ts";
import { holding } from "../lease.ts";
import { Later, Refused } from "../outcome.ts";
import { findDatabases, Platform, type Project } from "../platform.ts";
import { checkBuild } from "./check-build.ts";
import { orCantStart } from "./deploy-release.ts";
import type { SiteLabel } from "./labels.ts";
import { lookAt } from "./look.ts";
import { openRuntime } from "./runtime-client.ts";
import { siteScript, uploadFiles, versionOf } from "./site-script.ts";

/** What the bucket knows of a project's preview, so that everything that ends it can find it. */
const Placed = Schema.fromJsonString(
  Schema.Struct({
    /** Of its script, and the start of its address. */
    name: Schema.String,
    build: Schema.String,
  }),
);
const placeOf = (project: Project) => `${folderOf(project)}preview`;

/** `null` if the project has none. */
export const findPreview = Effect.fnUntraced(function* (project: Project) {
  const found = yield* readObject(placeOf(project));
  if (!found) return null;
  return yield* Effect.orDie(Schema.decodeEffect(Placed)(new TextDecoder().decode(found.bytes)));
});

const note = Effect.fnUntraced(function* (project: Project, placed: typeof Placed.Type) {
  const text = yield* Effect.orDie(Schema.encodeEffect(Placed)(placed));
  yield* writeObject(placeOf(project), new TextEncoder().encode(text));
});

/** It has no secret, no workflows, and only the door of the Runtime that changes nothing. */
const previewSettings = Effect.fnUntraced(function* (
  { name }: Project,
  { definition }: BuildManifest,
) {
  const { edge } = yield* Platform;
  // Nobody else has it, so nobody can run a handler of the build.
  const secret = Redacted.make(randomUUID());
  const bindingsOf = (release: number, version: string) =>
    siteBindings(definition, {
      PAKSHI: {
        type: "service",
        service: edge,
        entrypoint: entrypoints.previewToRuntime,
        props: { project: name, release },
      },
      WORKFLOWS: null,
      PREVIEW: { type: "plain_text", text: "yes" },
      VERSION: { type: "json", json: { id: version } },
      PAKSHI_SECRET: { type: "secret_text", text: secret },
    });
  return { bindingsOf, settings: "preview" };
});

const place = Effect.fnUntraced(function* (project: Project, build: string) {
  const { site, runtime } = yield* lookAt(project);
  const { database } = yield* findDatabases(project);
  if (!site || !runtime || database === null)
    return yield* new Refused({
      reason: `${project.name} isn't online, so a preview has nothing to show. Deploy it first.`,
    });
  const manifest = yield* readBuild(project, build);
  yield* checkBuild(project, manifest, yield* readRuntime(runtime.runtime), site, []);
  const open = yield* openRuntime(project, database);
  const settings = yield* previewSettings(project, manifest);
  const label: SiteLabel = {
    project: project.id,
    build,
    runtime: runtime.runtime,
    release: yield* open(runtime, { live: true }).prepare(manifest.definition),
    format: manifest.definition.format,
    settings: settings.settings,
  };

  const before = yield* findPreview(project);
  const name = before?.name ?? previewName(project.name, randomBytes(6).toString("hex"));
  // Before the script, because nobody would find one that isn't written down.
  if (!before) yield* note(project, { name, build });
  const { previews, sitesDomain } = yield* Platform;
  const script = { namespace: previews, name };
  const { script: content, rules } = yield* siteScript(project, manifest, settings, label);
  const proof = yield* uploadFiles(project, script, manifest, null);
  yield* orCantStart(
    uploadScript(script, { ...content, assets: { proof, workerFirst: false, rules } }),
  );
  if (before) yield* note(project, { name, build });
  return { address: `https://${name}.${sitesDomain}`, label };
});

/** Waits until the build answers, and says why it can't show its home page, or `null` if it can. */
const findProblem = (address: string, label: SiteLabel) =>
  testRelease({
    version: versionOf(label),
    release: label.release,
    open: openPage(address),
  }).pipe(
    Effect.as(null),
    Effect.catchTags({
      SiteCrashed: () =>
        Effect.succeed(
          "Its home page fails. A preview has no secrets, so a page that needs one can't work there.",
        ),
      NoAnswer: () => Effect.fail(new Later({ reason: "The preview isn't there yet." })),
    }),
  );

/**
 * Shows a build beside the live site, with the live data. A project has one preview, which keeps its
 * address until it ends. `problem` says why it can't show its home page, and it is there all the same.
 */
export const putPreview = Effect.fn("putPreview")(function* (project: Project, build: string) {
  const { address, label } = yield* holding(project, place(project, build));
  // Without holding the project, because it can take a minute, and a suspension must not wait for it.
  return { address, problem: yield* findProblem(address, label) };
});

/** For work that holds the project already. */
export const removePreview = Effect.fnUntraced(function* (project: Project) {
  const found = yield* findPreview(project);
  if (!found) return;
  const { previews } = yield* Platform;
  yield* deleteScript({ namespace: previews, name: found.name });
  yield* deleteObject(placeOf(project));
});

/** Also for a project that has no preview. The next one gets another address. */
export const endPreview = Effect.fn("endPreview")((project: Project) =>
  holding(project, Effect.as(removePreview(project), {})),
);
