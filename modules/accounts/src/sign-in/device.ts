import * as Option from "effect/Option";
import * as Schema from "effect/Schema";

/** Where a passkey was made, so that somebody can tell two of theirs apart. */
const Made = Schema.Struct({
  /** The address of the site. The passkey works only there. */
  host: Schema.String,
  /** Such as "Chrome", if the browser said so. */
  browser: Schema.NullOr(Schema.String),
  /** Such as "Android". */
  system: Schema.NullOr(Schema.String),
});
type Made = typeof Made.Type;

const readMade = Schema.decodeUnknownOption(Schema.fromJsonString(Made));
export const madeIn = (written: string): Made =>
  Option.getOrElse(readMade(written), () => ({ host: "", browser: null, system: null }));

type Known = readonly (readonly [name: string, sign: RegExp])[];
/** In this order, because most browsers also name those that they descend from. */
const browsers: Known = [
  ["Edge", /\bEdg(?:e|A|iOS)?\//u],
  ["Opera", /\bOPR\//u],
  ["Samsung Internet", /\bSamsungBrowser\//u],
  ["Firefox", /\b(?:Firefox|FxiOS)\//u],
  ["Chrome", /\b(?:Chrome|CriOS)\//u],
  ["Safari", /\bSafari\//u],
];
const systems: Known = [
  ["Android", /\bAndroid\b/u],
  ["iPhone", /\biPhone\b/u],
  ["iPad", /\biPad\b/u],
  ["Windows", /\bWindows\b/u],
  ["Mac", /\bMacintosh\b/u],
  ["ChromeOS", /\bCrOS\b/u],
  ["Linux", /\bLinux\b/u],
];
const nameIn = (known: Known, agent: string) =>
  known.find(([, sign]) => sign.test(agent))?.[0] ?? null;

/** For the column `made` of a passkey, from the page where somebody adds it. */
export function describeDevice({ url, headers }: { readonly url: URL; readonly headers: Headers }) {
  const agent = headers.get("User-Agent") ?? "";
  const made: Made = {
    host: url.hostname,
    browser: nameIn(browsers, agent),
    system: nameIn(systems, agent),
  };
  return JSON.stringify(made);
}
