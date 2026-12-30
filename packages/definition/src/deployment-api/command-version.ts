/** The newest version that anybody outside can have. Each release of Pakshi sets it to `commandVersion`. */
export const releasedCommandVersion = 0;

/**
 * Why each version is another one than that before it. As long as the last one isn't released, a
 * change adds a sentence to its reason, as for the format of a site.
 */
export const commandReasons = [
  "The first one. A rewind gives the Runtime the state of today, so that the site can close itself, and `secret renew` says whether it is part of a rewind. A project on Pakshi Cloud moves to another team, and not to another person. A site can be near visitors in Japan and Korea. The status of a project on Pakshi Cloud says who took it offline and why. An import knows people, says of whom a record is, and makes its IDs with a key of the site. The command sends build files to Pakshi Cloud. A restore identifies the backup by its UUID. A restore checks the size and SHA-256 of each destination file. The command names the backup and build when finishing a hosted restore. Project status lists separate previews and the command ends a preview by its ID. Hosted projects now belong to organizations. Transfers use the organization endpoint and name the receiving organization in the request and response. Pakshi Cloud reports OrganizationOwnerNeeded when an operation requires an organization owner. Hosted commands no longer issue Studio owner links. Pakshi Cloud returns the site's main address when the command connects a domain. Reviewers open Studio through a preview-only endpoint. First Studio setup replaces the owner password link and records the current hosting generation. Runtime status can report whether staffScope is required and which versions enforce it.",
];

/**
 * What the command has in common with a Runtime and with Pakshi Cloud. Each request says it. It is
 * another one after a change with which an earlier command can't go on, and not for a call or a field
 * that such a command doesn't know.
 */
export const commandVersion = commandReasons.length;

export const commandVersionHeader = "pakshi-command";
