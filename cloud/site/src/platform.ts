import { NotNow, Refused } from "@repo/cloud-contract";
import { type Cloud, Installation, openCloud, type Outcome } from "@repo/cloud-projects";
import * as Schema from "effect/Schema";
import { refused } from "pakshi";

import { site } from "./site";

const readInstallation = Schema.decodeUnknownSync(Schema.fromJsonString(Installation));

let opened: Cloud | undefined;

/** The half of Pakshi Cloud that runs the projects. It remembers how much Cloudflare still takes. */
export const openPlatform = () =>
  (opened ??= openCloud({
    installation: readInstallation(site.secrets.INSTALLATION),
    account: site.secrets.CLOUDFLARE_ACCOUNT,
    token: site.secrets.CLOUDFLARE_TOKEN,
    masterSecret: site.secrets.MASTER_SECRET,
    bucketKeys: { id: site.secrets.BUILDS_KEY_ID, secret: site.secrets.BUILDS_KEY_SECRET },
  }));

/**
 * All projects share the requests that Cloudflare takes, so nobody may use up those of the others.
 * `id` is the project or the organization for which somebody asks.
 */
export async function limitTo(times: number, what: string, id: string) {
  try {
    await site.rateLimit(what, { times, per: "hour", for: id });
  } catch (error) {
    if (!refused(error, "too_many")) throw error;
    throw new Refused({
      reason: `Pakshi Cloud does this ${times} times an hour, and it was more. Try again in an hour.`,
    });
  }
}

export function addressesOf(name: string) {
  const { sitesDomain, studioDomain } = readInstallation(site.secrets.INSTALLATION);
  return { address: `https://${name}.${sitesDomain}`, studio: `https://${name}.${studioDomain}` };
}

/** What a method of the platform found, for whoever waits for it now. */
export function foundIn<Found>(outcome: Outcome<Found>) {
  if (outcome.status === "refused") throw new Refused({ reason: outcome.reason });
  if (outcome.status === "later") throw new NotNow({ reason: outcome.reason });
  return outcome;
}
