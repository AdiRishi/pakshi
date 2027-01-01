import { placeNames } from "@repo/definition/hosting";
import { readPairs, writePairs } from "@repo/deploy/shared";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";

/** What Pakshi has to know about a script later. Cloudflare keeps it as the script's tags. */
const decode = <A>(schema: Schema.Codec<A, unknown>) => {
  const read = Schema.decodeUnknownOption(schema);
  return (tags: readonly string[]) => Option.getOrNull(read(readPairs(tags)));
};

/** Whose script it is. Every script has this. */
export const readOwner = decode(Schema.Struct({ project: Schema.String }));

const PreviousSite = Schema.Struct({
  build: Schema.String,
  runtime: Schema.String,
  worker: Schema.String,
  release: Schema.Int,
});

const SiteLabel = Schema.Struct({
  project: Schema.String,
  build: Schema.String,
  /** The version of the Runtime that prepared the release. */
  runtime: Schema.String,
  worker: Schema.String,
  release: Schema.FiniteFromString,
  format: Schema.FiniteFromString,
  /** A hash of what the site is bound to, apart from its release. */
  settings: Schema.String,
  /** Null means visitors saw the offline page. Older deployments may have no record. */
  previous: Schema.optionalKey(
    Schema.StringFromBase64Url.pipe(
      Schema.decodeTo(Schema.fromJsonString(Schema.NullOr(PreviousSite))),
    ),
  ),
  /** The highest release visitors got if the Runtime refused it. */
  refused: Schema.optionalKey(Schema.FiniteFromString),
});
export type SiteLabel = typeof SiteLabel.Type;
/** `null` for a site that isn't online. */
export const readSiteLabel = decode(SiteLabel);
export const writeSiteLabel = (label: SiteLabel) => writePairs(Schema.encodeSync(SiteLabel)(label));

const RuntimeConfig = Schema.Struct({
  domain: Schema.NullOr(Schema.String),
  place: Schema.NullOr(Schema.Literals(placeNames)),
  secretsChange: Schema.String,
  turnstile: Schema.optionalKey(Schema.String),
  previewOf: Schema.optionalKey(Schema.String),
});

const RuntimeLabel = Schema.Struct({
  attempt: Schema.String,
  project: Schema.String,
  /** The newest version that the script has. The site's object says which one visitors get. */
  runtime: Schema.String,
  /** A hash of what the Runtime is bound to. */
  settings: Schema.String,
  // Cloudflare excludes commas and ampersands from Worker tags.
  config: Schema.StringFromBase64Url.pipe(Schema.decodeTo(Schema.fromJsonString(RuntimeConfig))),
  /** The other versions that the script has. */
  keeps: Schema.optionalKey(Schema.String),
  /** Only when every version explicitly declares that it cannot enforce staffScope. */
  enforcesStaffScope: Schema.optionalKey(Schema.Literal("no")),
  /** Whether it is bound to a search index. A project keeps that, because an earlier build can come back. */
  search: Schema.optionalKey(Schema.Literal("yes")),
});
export type RuntimeLabel = typeof RuntimeLabel.Type;
export const readRuntimeLabel = decode(RuntimeLabel);
export const writeRuntimeLabel = (label: RuntimeLabel) =>
  writePairs(Schema.encodeSync(RuntimeLabel)(label));

const SiteMark = Schema.Struct({
  project: Schema.String,
  /** The highest release that visitors got, even if they went back to an earlier one. */
  release: Schema.optionalKey(Schema.FiniteFromString),
  /** When the data of the project goes, in milliseconds. Only a project that was deleted has it. */
  goesAt: Schema.optionalKey(Schema.FiniteFromString),
});
export type SiteMark = typeof SiteMark.Type;
/** What the site's script says about the project's past, also while the site is offline. */
const readMark = decode(Schema.Struct({ ...SiteMark.fields, refused: SiteLabel.fields.refused }));
export const readSiteMark = (tags: readonly string[]): SiteMark | null => {
  const mark = readMark(tags);
  return mark?.refused === undefined ? mark : { project: mark.project, release: mark.refused };
};
/** For a script that only keeps the name, its secrets and this. */
export const writeSiteMark = (mark: SiteMark) => writePairs(Schema.encodeSync(SiteMark)(mark));
