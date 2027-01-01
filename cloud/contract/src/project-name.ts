/** Single hyphens only, so that a longer name with a separator can never be a project's. */
const form = /^[a-z0-9]+(?:-[a-z0-9]+)*$/u;

/** Cloudflare allows 100 characters for the ID of a workflow's run, and 65 of them are taken. */
const longest = 32;

/** People would take these for Pakshi's own, or a mail server and a browser look for them. */
const reserved = new Set([
  "abuse",
  "account",
  "admin",
  "api",
  "app",
  "assets",
  "autoconfig",
  "autodiscover",
  "billing",
  "blog",
  "cdn",
  "cloud",
  "dashboard",
  "dev",
  "docs",
  "edge",
  "email",
  "engine",
  "ftp",
  "help",
  "hostmaster",
  "imap",
  "login",
  "mail",
  "mta-sts",
  // The console opens the creation form at /sites/new.
  "new",
  "no-reply",
  "noreply",
  "pakshi",
  "pop",
  "postmaster",
  "security",
  "smtp",
  "staging",
  "static",
  "status",
  "studio",
  "support",
  "test",
  "webmaster",
  "www",
  // The address of its preview would start with "xn--", which a browser reads as another alphabet.
  "xn",
]);

/**
 * Why a project can't have this name, or `null` if it can. The name is part of the project's
 * addresses, and the name of its Workers.
 */
export function refuseProjectName(name: string) {
  if (name.length < 2 || name.length > longest || !form.test(name))
    return `Use 2 to ${longest} lowercase letters and numbers, with single hyphens between them, such as my-shop.`;
  if (reserved.has(name)) return `The name "${name}" is reserved. Choose another one.`;
  return null;
}

/** Project names can never contain the separator, nor can a preview end with this suffix. */
export const studioSuffix = "--studio";

/** An encoded name can't end the host, so a request never reaches somebody else. */
export const addressAt = (name: string, domain: string) =>
  `https://${encodeURIComponent(name)}.${domain}`;

export const studioAt = (name: string, domain: string) => addressAt(name + studioSuffix, domain);
