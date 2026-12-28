/** What is written down about who did it. `about` in a line is what stands behind each. */
export const deeds = [
  "site.made",
  "site.deployed",
  /** The number of the release. */
  "site.went_back",
  /** A build that was refused, and won't go online by itself any more. */
  "site.dropped",
  "site.offline",
  "site.online",
  /** The same for a site that visitors never had. */
  "site.paused",
  "site.resumed",
  "site.deleted",
  "site.kept",
  /** The team that has it now. */
  "site.moved",
  /** The team that can take it over. */
  "site.offered",
  "site.offer_ended",
  /** The team that didn't want it. */
  "site.offer_declined",
  "preview.made",
  /** The name, and never the value. */
  "secret.set",
  "secret.deleted",
  "key.renewed",
  /** The hostname. */
  "domain.connected",
  "domain.removed",
  "domain.main",
  /** What the key is called. */
  "deploy_key.made",
  "deploy_key.ended",
  "data.exported",
  "data.restored",
  /** The time to which the records went back. */
  "data.rewound",
  "data.imported",
  /** The address of whoever becomes an owner. */
  "studio.owner_link",
  /** The address of the account. */
  "site.sign_in_link",
  "computer.connected",
  /** An address, here and below. */
  "person.invited",
  "person.removed",
  "person.role",
  "person.left_team",
  "administrator.made",
  "administrator.ended",
  /** The name of the team. */
  "team.made",
  "team.renamed",
  "team.deleted",
  /** A version of Pakshi, here and below. */
  "pakshi.tried",
  "pakshi.given",
  /** The number of emails in a day, for one project or for all. Empty if one has none of its own now. */
  "limits.emails",
  /** What the records of this website say was brought in line with Cloudflare. */
  "records.repaired",
] as const;
/** What began, and may never have ended, or was done, or didn't work. */
export const deedStates = ["began", "done", "failed"] as const;
export type DeedKind = (typeof deeds)[number];
