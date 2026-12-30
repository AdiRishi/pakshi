import { newSecret, sha256 } from "../values/secrets.ts";

/**
 * Who may give orders to a Runtime, for 15 minutes: whoever can write where nobody else can. They make
 * a key and leave an empty file there, named after the key's hash. In an owner's account that is the
 * site's bucket. On Pakshi Cloud, a restore lets a lead of the organization write into that one, so
 * there it is the installation's own bucket, and only Pakshi Cloud makes keys.
 */

/** What a key opens. On Pakshi Cloud, a command gets one that is only for what it does. */
export type DeployerPurpose = "everything" | "import" | "backup" | "erasures" | "restore";

const secondsValid = 900;

/** Where Pakshi keeps files of its own in a site's bucket. No file that somebody uploads gets there. */
export const ownFolder = "pakshi/";
/** Where the files for keys are in the bucket. */
export const deployersFolder = `${ownFolder}deployers/`;

const fileOf = async (endsAt: string, key: string) =>
  `${deployersFolder}${endsAt}.${await sha256(key)}`;

/** A new key, and the file that makes it valid. `now` is in milliseconds. */
export async function newDeployerKey(now: number, purpose: DeployerPurpose = "everything") {
  const endsAt = String(Math.floor(now / 1000) + secondsValid);
  const key = `${purpose}.${endsAt}.${newSecret()}`;
  return { key, file: await fileOf(endsAt, key) };
}

/** When a key stops working, in milliseconds. */
export const deployerKeyEnd = (key: string) => Number(key.split(".")[1]) * 1000;

/**
 * The file that the bucket has for a key which is still valid and opens one of these purposes, or
 * `null`. The hash is of the whole key, so nobody can give theirs another purpose or a later end.
 */
export async function deployerFileOf(
  key: string,
  purposes: readonly DeployerPurpose[],
  now: number,
) {
  const [purpose, endsAt = ""] = key.split(".");
  const isOpen = purposes.some((one) => one === purpose) && Number(endsAt) * 1000 > now;
  return isOpen ? fileOf(endsAt, key) : null;
}

/** Whether a file is of a key whose time is over, so that a command can delete it. */
export const isOldDeployerFile = (file: string, now: number) =>
  Number(file.slice(deployersFolder.length).split(".")[0]) * 1000 <= now;

/** After this many minutes a command that still runs makes another key. */
export const deployerKeyMinutes = 10;

/**
 * Names the version that has to answer, or none. Cloudflare still sends some requests to the version
 * before for a few seconds after a switch, and that one must not do the work.
 */
export const versionHeaderName = "Pakshi-Version";

/** Asks a site to name the version that answers, in `versionHeaderName`. */
export const whichVersionHeaderName = "Pakshi-Which-Version";
