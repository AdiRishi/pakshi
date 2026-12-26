/** What is written down about who did it. `about` in a line is what stands behind each. */
export const deeds = [
  "site.made",
  "site.deployed",
  /** The number of the release. */
  "site.went_back",
  "site.offline",
  "site.online",
  "site.deleted",
  "site.kept",
  /** The team that has it now. */
  "site.moved",
  /** The name, and never the value. */
  "secret.set",
  "secret.deleted",
  "key.renewed",
  /** The hostname. */
  "domain.connected",
  "domain.removed",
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
] as const;
export type DeedKind = (typeof deeds)[number];
