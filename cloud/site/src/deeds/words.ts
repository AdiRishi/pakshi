import type { DeedKind, deedStates } from "./kinds";

interface Told {
  readonly what: DeedKind;
  readonly project: string | null;
  readonly about: string | null;
  readonly state: (typeof deedStates)[number];
}

/** A line of what was done. Who did it and when stand beside it. */
export function describeDeed({ what, project, about, state }: Told) {
  const site = project ?? "";
  const on = about ?? "";
  const done = {
    "site.made": `Made ${site}`,
    "site.deployed": `Deployed ${site}`,
    "site.went_back": `Took ${site} back to release ${on}`,
    "site.offline": `Took ${site} offline`,
    "site.online": `Put ${site} online again`,
    "site.deleted": `Deleted ${site}`,
    "site.kept": `Brought ${site} back after it was deleted`,
    "site.moved": `Moved ${site} to the team ${on}`,
    "site.offered": `Offered ${site} to the team ${on}`,
    "site.offer_ended": `Took back the offer of ${site} to another team`,
    "preview.made": `Made a preview of ${site}`,
    "secret.set": `Set the secret ${on} of ${site}`,
    "secret.deleted": `Deleted the secret ${on} of ${site}`,
    "key.renewed": `Gave ${site} another key, which signed everybody out there`,
    "domain.connected": `Added the domain ${on} to ${site}`,
    "domain.removed": `Took the domain ${on} away from ${site}`,
    "domain.main": `Made ${on} the main address of ${site}`,
    "deploy_key.made": `Made the deploy key ${on} for ${site}`,
    "deploy_key.ended": `Ended the deploy key ${on} of ${site}`,
    "data.exported": `Copied all data of ${site}`,
    "data.restored": `Restored a backup into ${site}`,
    "data.rewound": `Took the records of ${site} back to ${on}`,
    "data.imported": `Got a key with which to import into ${site}`,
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
  if (state === "done") return done[what];
  /** For each that can still go wrong after somebody pressed the button. */
  const begun: Partial<Record<DeedKind, string>> = {
    "site.deployed": `Began to deploy ${site}`,
    "site.went_back": `Began to take ${site} back to release ${on}`,
    "preview.made": `Began to make a preview of ${site}`,
    "secret.set": `Began to set the secret ${on} of ${site}`,
    "secret.deleted": `Began to delete the secret ${on} of ${site}`,
    "key.renewed": `Began to give ${site} another key`,
    "domain.connected": `Began to add the domain ${on} to ${site}`,
    "domain.removed": `Began to take the domain ${on} away from ${site}`,
    "data.exported": `Began to copy all data of ${site}`,
    "data.restored": `Began to restore a backup into ${site}`,
    "data.rewound": `Began to take the records of ${site} back to ${on}`,
    "data.imported": `Asked for a key with which to import into ${site}`,
    "studio.owner_link": `Asked for a link with which ${on} becomes an owner in the Studio of ${site}`,
    "site.sign_in_link": `Asked for a link that signs in as ${on} on ${site}`,
  };
  const line = begun[what] ?? done[what];
  return state === "failed" ? `${line}, and it wasn't finished` : line;
}
