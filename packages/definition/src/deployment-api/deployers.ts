import { hmac, newSecret, sha256 } from "../values/secrets.ts";

/**
 * Who may give orders to a Runtime, for 15 minutes. In an owner's account, that is whoever can write
 * into the site's database: a command makes a key and writes its hash there. On Pakshi Cloud, a
 * restore lets an admin write into the database, so a row there proves nothing. The platform signs its
 * keys with the project's own secret instead.
 */

export const hashDeployerKey = sha256;

/** What a key opens. On Pakshi Cloud, a command gets one that is only for what it does. */
export type DeployerPurpose = "everything" | "import" | "backup" | "restore";

const secondsValid = 900;

/** The first key comes before the Runtime has made any table. */
export const createDeployers = `CREATE TABLE IF NOT EXISTS pakshi_deployers (
  key_hash TEXT PRIMARY KEY, ends_at INTEGER NOT NULL) STRICT`;

/** A new key, and the statements that make it valid. */
export async function newDeployerKey() {
  const key = `everything.${newSecret()}`;
  const statements = [
    createDeployers,
    `DELETE FROM pakshi_deployers WHERE ends_at <= unixepoch()`,
    `INSERT INTO pakshi_deployers
      VALUES ('${await hashDeployerKey(key)}', unixepoch() + ${secondsValid})`,
  ];
  return { key, statements };
}

/** Finds a row if the key with this hash is valid. */
export const findDeployer =
  "SELECT 1 FROM pakshi_deployers WHERE key_hash = ? AND ends_at > unixepoch()";

const signatureOf = (secret: string, content: string) => hmac(secret, `deployer ${content}`);

/** A key that `isSignedKeyFor` accepts with the same secret. `now` is in milliseconds. */
export async function signDeployerKey(secret: string, purpose: DeployerPurpose, now: number) {
  const content = `${purpose}.${Math.floor(now / 1000) + secondsValid}`;
  return `${content}.${await signatureOf(secret, content)}`;
}

/** Whether the platform has signed a key for one of these purposes, and it is still valid. */
export async function isSignedKeyFor(
  key: string,
  purposes: readonly DeployerPurpose[],
  { secret, now }: { readonly secret: string; readonly now: number },
) {
  const [purpose = "", endsAt = "", signature = ""] = key.split(".");
  if (!purposes.some((one) => one === purpose) || Number(endsAt) * 1000 <= now) return false;
  // Two hashes of it are compared, so that the time it takes says nothing about the right one.
  const right = await signatureOf(secret, `${purpose}.${endsAt}`);
  return (await sha256(signature)) === (await sha256(right));
}

/** After this many minutes a command that still runs makes another key. */
export const deployerKeyMinutes = 10;

/**
 * Names the version that has to answer, or none. Cloudflare still sends some requests to the version
 * before for a few seconds after a switch, and that one must not do the work.
 */
export const versionHeaderName = "Pakshi-Version";

/** Asks a site to name the version that answers, in `versionHeaderName`. */
export const whichVersionHeaderName = "Pakshi-Which-Version";
