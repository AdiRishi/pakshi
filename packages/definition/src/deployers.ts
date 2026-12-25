/**
 * Who may deploy. A command makes a key and writes its hash into the site's database, which needs
 * write access to the owner's Cloudflare account. The Runtime then takes orders from whoever has the
 * key, for 15 minutes. The database's own clock counts them.
 */

const hex = (bytes: Uint8Array) =>
  Array.from(bytes, (byte) => byte.toString(16).padStart(2, "0")).join("");

export const hashDeployerKey = async (key: string) =>
  hex(new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(key))));

/** A new key, and the statements that make it valid. */
export async function newDeployerKey() {
  const key = hex(crypto.getRandomValues(new Uint8Array(32)));
  const statements = [
    `CREATE TABLE IF NOT EXISTS pakshi_deployers (
      key_hash TEXT PRIMARY KEY, ends_at INTEGER NOT NULL) STRICT`,
    `DELETE FROM pakshi_deployers WHERE ends_at <= unixepoch()`,
    `INSERT INTO pakshi_deployers VALUES ('${await hashDeployerKey(key)}', unixepoch() + 900)`,
  ];
  return { key, statements };
}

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
