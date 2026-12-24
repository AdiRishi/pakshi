import { createHmac } from "node:crypto";

/**
 * Makes one of a project's own secrets from the installation's key, so nothing has to store it.
 * One of them never reveals the key or another project's secret.
 */
export function projectSecret(
  key: string,
  purpose: "runtime" | "record" | "domains",
  project: string,
) {
  return createHmac("sha256", key).update(`${purpose}:${project}`).digest("hex");
}
