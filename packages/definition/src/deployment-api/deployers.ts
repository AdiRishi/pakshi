import { hmac, newSecret, sha256 } from "../values/secrets.ts";

/**
 * Who may give orders to a Runtime, for 15 minutes. In an owner's account, that is whoever can write
 * into the site's bucket: a command makes a key and leaves an empty file there, named after the
 * key's hash. Nobody else can write there, and the site's database can't be reached from outside. On
 * Pakshi Cloud, a restore lets an admin write into the bucket, so a file there proves nothing. The
 * platform signs its keys with the project's own secret instead.
 */

/** What a key opens. On Pakshi Cloud, a command gets one that is only for what it does. */
export type DeployerPurpose = "everything" | "import" | "backup" | "restore";

const secondsValid = 900;

/** Where the files for keys are in the site's bucket. No file that somebody uploads gets there. */
export const deployersFolder = "pakshi/deployers/";

const fileOf = async (endsAt: string, key: string) =>
  `${deployersFolder}${endsAt}.${await sha256(key)}`;

/** A new key, and the file that makes it valid. `now` is in milliseconds. */
export async function newDeployerKey(now: number) {
  const endsAt = String(Math.floor(now / 1000) + secondsValid);
  const key = `everything.${endsAt}.${newSecret()}`;
  return { key, file: await fileOf(endsAt, key) };
}

/** When a key stops working, in milliseconds. Both kinds of key say it in the same place. */
export const deployerKeyEnd = (key: string) => Number(key.split(".")[1]) * 1000;

/** The file that the bucket has for a key that is still valid, or `null` if its time is over. */
export async function deployerFileOf(key: string, now: number) {
  const [, endsAt = ""] = key.split(".");
  return Number(endsAt) * 1000 > now ? fileOf(endsAt, key) : null;
}

/** Whether a file is of a key whose time is over, so that a command can delete it. */
export const isOldDeployerFile = (file: string, now: number) =>
  Number(file.slice(deployersFolder.length).split(".")[0]) * 1000 <= now;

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
