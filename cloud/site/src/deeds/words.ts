import type { DeedKind } from "./kinds";

interface Told {
  readonly what: DeedKind;
  readonly project: string | null;
  readonly about: string | null;
}

/** A line of what was done. Who did it and when stand beside it. */
export function describeDeed({ what, project, about }: Told) {
  const site = project ?? "";
  const on = about ?? "";
  const words = {
    "site.made": `Made ${site}`,
    "site.deployed": `Deployed ${site}`,
    "site.went_back": `Took ${site} back to release ${on}`,
    "site.offline": `Took ${site} offline`,
    "site.online": `Put ${site} online again`,
    "site.deleted": `Deleted ${site}`,
    "site.kept": `Brought ${site} back after it was deleted`,
    "site.moved": `Moved ${site} to the team ${on}`,
    "secret.set": `Set the secret ${on} of ${site}`,
    "secret.deleted": `Deleted the secret ${on} of ${site}`,
    "key.renewed": `Gave ${site} another key, which signed everybody out there`,
    "domain.connected": `Added the domain ${on} to ${site}`,
    "domain.removed": `Took the domain ${on} away from ${site}`,
    "deploy_key.made": `Made the deploy key ${on} for ${site}`,
    "deploy_key.ended": `Ended the deploy key ${on} of ${site}`,
    "data.exported": `Copied all data of ${site}`,
    "data.restored": `Began to restore a backup into ${site}`,
    "data.rewound": `Took the records of ${site} back to ${on}`,
    "data.imported": `Imported into ${site}`,
    "studio.owner_link": `Made a link with which ${on} becomes an owner in the Studio of ${site}`,
    "site.sign_in_link": `Made a link that signs in as ${on} on ${site}`,
    "computer.connected": `Connected the computer ${on}`,
    "person.invited": `Added ${on}`,
    "person.removed": `Removed ${on}`,
    "person.role": `Changed the role of ${on}`,
    "person.left_team": `Took ${on} out of a team`,
    "administrator.made": `Made ${on} an administrator`,
    "administrator.ended": `Ended the administrator role of ${on}`,
    "team.made": `Made the team ${on}`,
    "team.renamed": `Renamed a team to ${on}`,
    "team.deleted": `Deleted the team ${on}`,
  } satisfies Record<DeedKind, string>;
  return words[what];
}
