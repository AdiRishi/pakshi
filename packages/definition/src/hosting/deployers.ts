import { newSecret, sha256 } from "../values/secrets.ts";

/**
 * Who may deploy. A command makes a key and writes its hash into the site's database, which needs
 * write access to the owner's Cloudflare account. The Runtime then takes orders from whoever has the
 * key, for 15 minutes. The database's own clock counts them.
 */

export const hashDeployerKey = sha256;

/**
 * What a key opens. On Pakshi Cloud, somebody who may import but not make owners of Studio gets a key
 * that is only for that.
 */
export type DeployerPurpose = "everything" | "import" | "backup" | "restore";

/** A new key, and the statements that make it valid. */
export async function newDeployerKey(purpose: DeployerPurpose = "everything") {
  // The purpose is a part of what is hashed, so nobody can change it.
  const key = `${purpose}.${newSecret()}`;
  const statements = [
    `CREATE TABLE IF NOT EXISTS pakshi_deployers (
      key_hash TEXT PRIMARY KEY, ends_at INTEGER NOT NULL) STRICT`,
    `DELETE FROM pakshi_deployers WHERE ends_at <= unixepoch()`,
    `INSERT INTO pakshi_deployers VALUES ('${await hashDeployerKey(key)}', unixepoch() + 900)`,
  ];
  return { key, statements };
}

export const isKeyFor = (key: string, purposes: readonly DeployerPurpose[]) =>
  purposes.some((purpose) => key.startsWith(`${purpose}.`));

/** Finds a row if the key with this hash is valid. */
export const findDeployer =
  "SELECT 1 FROM pakshi_deployers WHERE key_hash = ? AND ends_at > unixepoch()";

/** After this many minutes a command that still runs makes another key. */
export const deployerKeyMinutes = 10;

/**
 * Names the version that has to answer, or none. Cloudflare still sends some requests to the version
 * before for a few seconds after a switch, and that one must not do the work.
 */
export const versionHeaderName = "Pakshi-Version";

/** Asks a site to name the version that answers, in `versionHeaderName`. */
export const whichVersionHeaderName = "Pakshi-Which-Version";
