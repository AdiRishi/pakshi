import * as Effect from "effect/Effect";

import { ownAssets, uploadAssets } from "../../cloudflare/assets.ts";
import {
  type NewBinding,
  readVersion,
  uploadVersion,
  type Version,
} from "../../cloudflare/workers.ts";
import { FilesGone } from "../errors.ts";
import { readAssetsRecord } from "./assets-record.ts";
import { hasSiteObject } from "./bindings.ts";

export const secretNames = ({ bindings = [] }: Version) =>
  bindings.flatMap(({ name, type }) => (type === "secret_text" ? [name] : []));

/**
 * Uploads the same code again with other settings. The secrets come from `secretsOf`, because an
 * earlier version still has the values of its time. `change` replaces or removes single bindings.
 */
export const copyVersion = Effect.fn("copyVersion")(function* (
  worker: string,
  source: Version,
  {
    secretsOf,
    change,
    tag,
  }: {
    readonly secretsOf: Version;
    readonly change: ReadonlyMap<string, NewBinding | null>;
    readonly tag: string;
  },
) {
  const { modules = [], ...version } = yield* readVersion(worker, source.id, { withCode: true });
  const inherit = (name: string, { id }: Version): NewBinding => ({
    type: "inherit",
    name,
    version_id: id,
  });
  const bindings = new Map([
    ...(version.bindings ?? []).flatMap(({ name, type }) =>
      type === "secret_text" ? [] : [[name, inherit(name, source)] as const],
    ),
    ...secretNames(secretsOf).map((name) => [name, inherit(name, secretsOf)] as const),
    ...change,
  ]);

  const { own, earlier } = readAssetsRecord({ ...version, modules });
  const wanted = [...own, ...earlier];
  const uploaded = wanted.length ? yield* uploadAssets(ownAssets(worker), [], wanted) : null;
  const kept = new Set(uploaded?.kept.map(({ path }) => path));
  if (own.some(({ path }) => !kept.has(path))) return yield* new FilesGone({ worker });

  return yield* uploadVersion(worker, {
    main: version.main_module,
    modules,
    compatibility: {
      date: version.compatibility_date,
      flags: version.compatibility_flags ?? [],
    },
    bindings: [...bindings.values()].flatMap((binding) => binding ?? []),
    // Cloudflare refuses to deploy a version that leaves out a class which the Worker has.
    objects: (version.bindings ?? []).flatMap(({ type, class_name }) =>
      type === "durable_object_namespace" && class_name !== undefined ? [class_name] : [],
    ),
    assets: uploaded && {
      proof: uploaded.proof,
      workerFirst: hasSiteObject(version),
    },
    tag,
  });
});
