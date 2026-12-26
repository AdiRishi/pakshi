/**
 * How much of a restore has reached a database. It is there from the first row until the last one,
 * and as long as it is, the Runtime prepares no release.
 */
export const restoringTable = "pakshi_restoring";

/**
 * Takes the place of the table above once all records are there, until visitors get a release with
 * them. Its only row names the release being tested. While either table is there, the key for a restore
 * opens the site. A command that stopped can resume even if the site needed a repair.
 */
export const restoredTable = "pakshi_restored";

/**
 * Is there during a rewind. It is empty while the records are still today's. While they are earlier
 * ones, `way_back` has the bookmark of today's and `at` the time of that. Until it is gone, only a deployer gets an
 * answer. The clock would do again what was done since then, and people who were
 * removed since then could sign in.
 */
export const rewindingTable = "pakshi_rewinding";

/** Closes the site. An empty table says that the records are still those of today. */
export const createRewinding = `CREATE TABLE IF NOT EXISTS ${rewindingTable} (way_back TEXT NOT NULL, at INTEGER NOT NULL)`;
