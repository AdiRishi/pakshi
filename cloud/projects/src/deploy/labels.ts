import * as Option from "effect/Option";
import * as Schema from "effect/Schema";

/** What Pakshi has to know about a script later. Cloudflare keeps it as the script's tags. */
const decode = <A>(schema: Schema.Codec<A, unknown>) => {
  const read = Schema.decodeUnknownOption(schema);
  return (tags: readonly string[]) =>
    Option.getOrNull(
      read(Object.fromEntries(tags.map((tag) => [tag.split(":")[0], tag.split(":")[1]]))),
    );
};
const encode = (label: { readonly [name: string]: string }) =>
  Object.entries(label).map(([name, value]) => `${name}:${value}`);

/** Whose script it is. Every script has this. */
export const readOwner = decode(Schema.Struct({ project: Schema.String }));

const SiteLabel = Schema.Struct({
  project: Schema.String,
  build: Schema.String,
  /** The version of the Runtime that prepared the release. */
  runtime: Schema.String,
  release: Schema.FiniteFromString,
  format: Schema.FiniteFromString,
});
export type SiteLabel = typeof SiteLabel.Type;
/** `null` for a site that isn't online. */
export const readSiteLabel = decode(SiteLabel);
export const writeSiteLabel = (label: SiteLabel) => encode(Schema.encodeSync(SiteLabel)(label));

const RuntimeLabel = Schema.Struct({
  project: Schema.String,
  runtime: Schema.String,
  /** A hash of what the Runtime is bound to. */
  settings: Schema.String,
});
export type RuntimeLabel = typeof RuntimeLabel.Type;
export const readRuntimeLabel = decode(RuntimeLabel);
export const writeRuntimeLabel = (label: RuntimeLabel) => encode(label);

/** For a script that only keeps the name and its secrets. */
export const writeOwner = (project: string) => encode({ project });
