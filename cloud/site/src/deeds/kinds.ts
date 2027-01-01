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
  /** The organization that has it now. */
  "site.moved",
  /** The organization that can take it over. */
  "site.offered",
  "site.offer_ended",
  /** The organization that didn't want it. */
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
  /** The member's email and the site permission. */
  "permission.granted",
  "permission.revoked",
  "data.exported",
  "data.restored",
  /** The time to which the records went back. */
  "data.rewound",
  "data.imported",
  /** The proposed first owner. Only a queued invitation counts as a nomination. */
  "studio.recovery",
  "studio.nominated",
  "studio.pending",
  "studio.initialized",
  /** The address of the account. */
  "site.sign_in_link",
  "computer.connected",
  /** An address, here and below. The line also names the organization and the role. */
  "person.invited",
  "person.joined",
  "person.declined",
  "person.invitation_revoked",
  "person.removed",
  "person.role",
  "person.left_organization",
  "administrator.made",
  "administrator.ended",
  /** The name of the organization. */
  "organization.made",
  "organization.renamed",
  "organization.deleted",
  /** A version of Pakshi, here and below. */
  "pakshi.tried",
  "pakshi.given",
  /** The number of emails in a day, for one project or for all. Empty if one has none of its own now. */
  "limits.emails",
  "limits.audio_near",
  "limits.audio_spent",
  "limits.audio_paused",
  "limits.storage_near",
  "limits.storage_spent",
  "limits.storage_paused",
  "limits.mail_near",
  "limits.workflows_near",
  "limits.mail_spent",
  "limits.workflows_spent",
  "limits.mail_paused",
  "limits.workflows_paused",
  "limits.search_near",
  "limits.projects_near",
  "limits.search_spent",
  "limits.projects_spent",
  "limits.search_paused",
  "limits.projects_paused",
  /** What the records of this website say was brought in line with Cloudflare. */
  "records.repaired",
  /** The other way round: Cloudflare got what the record of a site says. */
  "records.applied",
] as const;

/** What somebody looks for in the history of everything. Each kind is in one of these. */
export const deedAreas = ["releases", "sites", "people", "access", "data", "installation"] as const;
export type DeedArea = (typeof deedAreas)[number];

const areaOf: Record<DeedKind, DeedArea> = {
  "site.made": "sites",
  "site.deployed": "releases",
  "site.went_back": "releases",
  "site.dropped": "releases",
  "site.offline": "sites",
  "site.online": "sites",
  "site.paused": "sites",
  "site.resumed": "sites",
  "site.deleted": "sites",
  "site.kept": "sites",
  "site.moved": "sites",
  "site.offered": "sites",
  "site.offer_ended": "sites",
  "site.offer_declined": "sites",
  "preview.made": "releases",
  "secret.set": "access",
  "secret.deleted": "access",
  "key.renewed": "access",
  "domain.connected": "sites",
  "domain.removed": "sites",
  "domain.main": "sites",
  "deploy_key.made": "access",
  "deploy_key.ended": "access",
  "permission.granted": "access",
  "permission.revoked": "access",
  "data.exported": "data",
  "data.restored": "data",
  "data.rewound": "data",
  "data.imported": "data",
  "studio.recovery": "access",
  "studio.nominated": "access",
  "studio.pending": "access",
  "studio.initialized": "access",
  "site.sign_in_link": "access",
  "computer.connected": "access",
  "person.invited": "people",
  "person.joined": "people",
  "person.declined": "people",
  "person.invitation_revoked": "people",
  "person.removed": "people",
  "person.role": "people",
  "person.left_organization": "people",
  "administrator.made": "people",
  "administrator.ended": "people",
  "organization.made": "people",
  "organization.renamed": "people",
  "organization.deleted": "people",
  "pakshi.tried": "installation",
  "pakshi.given": "installation",
  "limits.emails": "installation",
  "limits.audio_near": "installation",
  "limits.audio_spent": "installation",
  "limits.audio_paused": "installation",
  "limits.storage_near": "installation",
  "limits.storage_spent": "installation",
  "limits.storage_paused": "installation",
  "limits.mail_near": "installation",
  "limits.workflows_near": "installation",
  "limits.mail_spent": "installation",
  "limits.workflows_spent": "installation",
  "limits.mail_paused": "installation",
  "limits.workflows_paused": "installation",
  "limits.search_near": "installation",
  "limits.projects_near": "installation",
  "limits.search_spent": "installation",
  "limits.projects_spent": "installation",
  "limits.search_paused": "installation",
  "limits.projects_paused": "installation",
  "records.repaired": "installation",
  "records.applied": "installation",
};
export const kindsIn = (area: DeedArea) => deeds.filter((kind) => areaOf[kind] === area);

/** What began, and may never have ended, or was done, or didn't work. */
export const deedStates = ["began", "done", "failed"] as const;
export type DeedKind = (typeof deeds)[number];
