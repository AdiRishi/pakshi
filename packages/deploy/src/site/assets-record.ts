import * as Option from "effect/Option";
import * as Schema from "effect/Schema";

import { textModule } from "../build/files.ts";
import type { Asset } from "../cloudflare/assets.ts";
import type { Version } from "../cloudflare/workers.ts";

/** What the Runtime calls the files of Studio. */
export const studioBinding = "STUDIO";

const name = "pakshi-assets.json";
const Assets = Schema.Array(
  Schema.Struct({ path: Schema.String, hash: Schema.String, size: Schema.Int }),
);
const Record = Schema.fromJsonString(
  Schema.Struct({
    own: Assets,
    /** From the release before, for pages that are still open in a browser. */
    earlier: Assets,
  }),
);

/**
 * Cloudflare doesn't tell which files a version has. So each version carries the list, as a module
 * that nothing imports.
 */
export const writeAssetsRecord = (own: readonly Asset[], earlier: readonly Asset[]) => {
  const entries = (assets: readonly Asset[]) =>
    assets.map(({ path, hash, size }) => ({ path, hash, size }));
  return textModule(name, JSON.stringify({ own: entries(own), earlier: entries(earlier) }));
};

export const isAssetsRecord = (module: { readonly name: string }) => module.name === name;

export const readAssetsRecord = ({ modules }: Version) => {
  const text = modules?.find(isAssetsRecord)?.content_base64 ?? "";
  return Schema.decodeOption(Record)(Buffer.from(text, "base64").toString("utf8")).pipe(
    Option.getOrElse(() => ({ own: [], earlier: [] })),
  );
};

/** Vite puts a hash of the content in these names, so an old one can't show anything wrong. */
export const isImmutable = ({ path }: Asset) => /^\/(?:studio\/)?assets\//u.test(path);

/** The files that a page of this version can still ask for later. */
export const assetsToKeep = (version: Version, next: readonly Asset[]) => {
  const replaced = new Set(next.map(({ path }) => path));
  return readAssetsRecord(version).own.filter(
    (asset) => isImmutable(asset) && !replaced.has(asset.path),
  );
};
