import { NotNow, Refused } from "@repo/cloud-contract";
import { Installation, openCloud, type Outcome } from "@repo/cloud-projects";
import * as Schema from "effect/Schema";

import { site } from "./site";

const readInstallation = Schema.decodeUnknownSync(Schema.fromJsonString(Installation));

/** The half of Pakshi Cloud that runs the projects. */
export const openPlatform = () =>
  openCloud({
    installation: readInstallation(site.secrets.INSTALLATION),
    account: site.secrets.CLOUDFLARE_ACCOUNT,
    token: site.secrets.CLOUDFLARE_TOKEN,
    masterSecret: site.secrets.MASTER_SECRET,
    bucketKeys: { id: site.secrets.BUILDS_KEY_ID, secret: site.secrets.BUILDS_KEY_SECRET },
  });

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
