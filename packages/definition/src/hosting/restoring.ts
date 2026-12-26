/**
 * How much of a restore has reached a database. It is there from the first row until the last one,
 * and as long as it is, the Runtime prepares no release.
 */
export const restoringTable = "pakshi_restoring";

/**
 * Takes the place of the table above once all records are there, until visitors get a release with
 * them. As long as one of the two is there, the key for a restore opens the site, so a command that
 * stopped can go on, also if the site's code had to be repaired in between.
 */
export const restoredTable = "pakshi_restored";

/**
 * Is there during a rewind. It is empty while the records are still today's, and has the bookmark of
 * today's in `way_back` while they are earlier ones. Until it is gone, only a deployer gets an
 * answer. The clock would do again what was done since then, and people who were
 * removed since then could sign in.
 */
export const rewindingTable = "pakshi_rewinding";
