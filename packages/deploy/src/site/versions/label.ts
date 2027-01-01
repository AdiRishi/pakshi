import * as Option from "effect/Option";
import * as Schema from "effect/Schema";

import type { Version } from "../../cloudflare/workers.ts";
import { readPairs, writePairs } from "./pairs.ts";

/** What Pakshi has to know about a version later. Cloudflare keeps it as the version's tag. */
const Label = Schema.Struct({
  /** A hash of everything that was built. */
  build: Schema.String,
  /** "yes" identifies a capable shell. "no" requires every version to be incapable. */
  enforcesStaffScope: Schema.optionalKey(Schema.Literals(["yes", "no"])),
  /** Only a version of the site is a release. */
  release: Schema.optionalKey(Schema.FiniteFromString),
  /** The format of a release's definition. */
  format: Schema.optionalKey(Schema.FiniteFromString),
  /** How often the secrets were changed before this version. */
  secrets: Schema.FiniteFromString,
});
export type Label = typeof Label.Type;

const decode = Schema.decodeUnknownOption(Label);
const encode = Schema.encodeSync(Label);

export const writeLabel = (label: Label) => writePairs(encode(label)).join(" ");

/** `null` for a placeholder, and for a version that somebody made without Pakshi. */
export const readLabel = ({ annotations }: Version) =>
  Option.getOrNull(decode(readPairs(annotations?.workersTag?.split(" ") ?? [])));
