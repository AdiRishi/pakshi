import { hashedAssets, studioAssets } from "@repo/definition/hosting";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";

import { textModule } from "../../build/files.ts";
import type { Asset } from "../../cloudflare/assets.ts";
import type { Version } from "../../cloudflare/workers.ts";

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

const isAssetsRecord = (module: { readonly name: string }) => module.name === name;

export const readAssetsRecord = ({ modules }: Version) => {
  const text = modules?.find(isAssetsRecord)?.content_base64 ?? "";
  return Schema.decodeOption(Record)(Buffer.from(text, "base64").toString("utf8")).pipe(
    Option.getOrElse(() => ({ own: [], earlier: [] })),
  );
};

/**
 * The files of a version of the Runtime that stays in the script: its page, and what that page asks
 * for. The record of a Runtime Worker has the newest version's files as `own`, and those of the
 * version that it kept as `earlier`.
 */
export const filesOfRuntime = (
  { own, earlier }: { readonly own: readonly Asset[]; readonly earlier: readonly Asset[] },
  page: string,
  next: readonly Pick<Asset, "path">[],
) => {
  const replaced = new Set(next.map(({ path }) => path));
  const files = own.some(({ path }) => path === page) ? own : earlier;
  return files.filter(({ path }) => !replaced.has(path));
};

/** Pages still open in a browser can request the last release's hashed files. */
export const filesToKeep = <File extends Pick<Asset, "path">>(
  origin: "site" | "studio",
  before: readonly File[],
  next: readonly Pick<Asset, "path">[],
) => {
  const replaced = new Set(next.map(({ path }) => path));
  const directory = origin === "site" ? `/${hashedAssets}/` : studioAssets;
  return before.filter(({ path }) => path.startsWith(directory) && !replaced.has(path));
};
