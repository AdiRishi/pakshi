import type { SiteDefinition } from "@repo/definition";
import { SiteDefinitionSchema } from "@repo/definition/schema";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Path from "effect/Path";
import * as Schema from "effect/Schema";

import type { AssetWithBytes } from "../cloudflare/assets.ts";
import type { Module } from "../cloudflare/workers.ts";
import { BuildUnreadable, moduleOf, readFiles, textModule } from "./files.ts";
import { fingerprint } from "./fingerprint.ts";

export interface SiteBuild {
  readonly fingerprint: string;
  readonly definition: SiteDefinition;
  readonly main: string;
  readonly modules: readonly Module[];
  readonly compatibility: { readonly date: string; readonly flags: readonly string[] };
  readonly assets: readonly AssetWithBytes[];
}

const PakshiFile = Schema.Struct({ definition: SiteDefinitionSchema });
const WorkerConfig = Schema.Struct({
  compatibilityDate: Schema.String,
  compatibilityFlags: Schema.optionalKey(Schema.Array(Schema.String)),
  manifest: Schema.Struct({ mainModule: Schema.String }),
});

/** Cloudflare reads these from among the modules, and never gives them to a browser. */
const assetRules = ["_headers", "_redirects"];
const notServed = [...assetRules, ".assetsignore"];

/**
 * Reads what `vite build` leaves in `.cloudflare/output/v1`. It is Cloudflare's Build Output, and
 * `pakshi.json` beside it, which has the site's definition.
 */
export const readBuild = Effect.fn("readBuild")(
  function* (directory: string) {
    const fs = yield* FileSystem.FileSystem;
    const path = yield* Path.Path;
    const read = <A>(file: string, schema: Schema.Codec<A, unknown>) =>
      fs.readFileString(path.join(directory, file)).pipe(
        Effect.flatMap(Schema.decodeEffect(Schema.fromJsonString(schema))),
        Effect.catchTag("SchemaError", ({ message }) =>
          Effect.fail(new BuildUnreadable({ directory, detail: `${file} is wrong: ${message}.` })),
        ),
      );
    const { definition } = yield* read("pakshi.json", PakshiFile);
    const config = yield* read("workers/default/worker.config.json", WorkerConfig);
    const code = yield* readFiles(path.join(directory, "workers/default/bundle"));
    const files = yield* readFiles(path.join(directory, "workers/default/assets"));

    const rules = files.filter(({ name }) => assetRules.includes(name));
    const assets = files
      .filter(({ name }) => !notServed.includes(name))
      .map(({ name, bytes }) => ({
        path: `/${name}`,
        // Cloudflare keeps the content type with the hash, and it follows from the extension.
        hash: fingerprint([bytes, path.extname(name)]),
        size: bytes.byteLength,
        bytes,
      }));
    const compatibility = {
      date: config.compatibilityDate,
      flags: config.compatibilityFlags ?? [],
    };
    const build: SiteBuild = {
      definition,
      main: config.manifest.mainModule,
      modules: [
        ...code.map(({ name, bytes }) => moduleOf(name, bytes)),
        ...rules.map(({ name, bytes }) => textModule(name, Buffer.from(bytes).toString("utf8"))),
      ],
      compatibility,
      assets,
      fingerprint: fingerprint([
        JSON.stringify([definition, compatibility, config.manifest.mainModule]),
        ...[...code, ...rules].flatMap(({ name, bytes }) => [name, bytes]),
        ...assets.flatMap((asset) => [asset.path, asset.hash]),
      ]),
    };
    return build;
  },
  (effect, directory) =>
    effect.pipe(
      Effect.catchTag("PlatformError", ({ message }) =>
        Effect.fail(new BuildUnreadable({ directory, detail: `${message}.` })),
      ),
    ),
);
