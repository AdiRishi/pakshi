import { NotNow, Refused } from "@repo/cloud-contract";
import { type Cloud, Installation, openCloud, type Outcome } from "@repo/cloud-projects";
import * as Schema from "effect/Schema";
import { refused } from "pakshi";

import { site } from "./site";

const readInstallation = Schema.decodeUnknownSync(Schema.fromJsonString(Installation));

let read: Installation | undefined;
const installation = () => (read ??= readInstallation(site.secrets.INSTALLATION));

let opened: Cloud | undefined;

/** The half of Pakshi Cloud that runs the projects. It remembers how much Cloudflare still takes. */
export const openPlatform = () =>
  (opened ??= openCloud({
    installation: installation(),
    account: site.secrets.CLOUDFLARE_ACCOUNT,
    token: site.secrets.CLOUDFLARE_TOKEN,
    masterSecret: site.secrets.MASTER_SECRET,
    bucketKeys: { id: site.secrets.BUILDS_KEY_ID, secret: site.secrets.BUILDS_KEY_SECRET },
  }));

/**
 * All projects share the requests that Cloudflare takes, so nobody may use up those of the others.
 * `id` is the project or the organization for which somebody asks. With `NotNow`, a command that is
 * in the middle of something waits and asks again.
 */
export async function limitTo(
  times: number,
  what: string,
  id: string,
  per: "minute" | "hour" = "hour",
  Problem: typeof Refused | typeof NotNow = Refused,
) {
  try {
    await site.rateLimit(what, { times, per, for: id });
  } catch (error) {
    if (!refused(error, "too_many")) throw error;
    const period = per === "hour" ? "an hour" : "a minute";
    throw new Problem({
      reason: `Pakshi Cloud does this ${times} times ${period}, and it was more. Try again in ${period}.`,
    });
  }
}

export function addressesOf(name: string) {
  const { sitesDomain, studioDomain } = installation();
  return { address: `https://${name}.${sitesDomain}`, studio: `https://${name}.${studioDomain}` };
}

/** Where emails and payments lead: its main domain, or the address that every project has. */
export const mainAddressOf = (name: string, main: { readonly hostname: string } | null) =>
  main ? `https://${main.hostname}` : addressesOf(name).address;

/** What comes after a project's name in the address of its site. */
export const sitesDomain = () => installation().sitesDomain;

/** What a method of the platform found, for whoever waits for it now. */
export function foundIn<Found>(outcome: Outcome<Found>) {
  if (outcome.status === "refused") throw new Refused({ reason: outcome.reason });
  if (outcome.status === "later")
    throw new NotNow({ reason: `${outcome.reason} Try again in a minute.` });
  const { status: _, ...found } = outcome;
  return found;
}
