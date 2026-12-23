import { randomBytes, randomUUID } from "node:crypto";
import { lstatSync, readFileSync, renameSync, writeFileSync } from "node:fs";

// The caller holds the environment lock while creating or reading the secret.
export function siteAuthSecret(path: string) {
  const file = lstatSync(path, { throwIfNoEntry: false });
  if (!file) {
    const secret = randomBytes(32).toString("hex");
    const temporary = path + "." + randomUUID();
    writeFileSync(temporary, secret, { flag: "wx", mode: 0o600 });
    renameSync(temporary, path);
    return secret;
  }
  if (!file.isFile() || (file.mode & 0o777) !== 0o600)
    throw new Error("The site Auth secret must be a private file with mode 0600.");
  const secret = readFileSync(path, "utf8");
  if (!/^[a-f0-9]{64}$/u.test(secret)) throw new Error("The stored site Auth secret is invalid.");
  return secret;
}
