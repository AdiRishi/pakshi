import { existsSync, readFileSync } from "node:fs";
import { parseEnv } from "node:util";

import { selectSiteSettings, type SiteSettings } from "@repo/protocol";

/** Holds the test values for local development. Git ignores it. */
export const localSettingsFile = ".dev.vars";

export function localValues() {
  return existsSync(localSettingsFile) ? parseEnv(readFileSync(localSettingsFile, "utf8")) : {};
}

export function localSettings(declared: SiteSettings) {
  try {
    return selectSiteSettings(declared, localValues());
  } catch (cause) {
    if (!(cause instanceof Error)) throw cause;
    throw new Error(
      `${cause.message}\nPut test values in ${localSettingsFile}, one NAME=value on each line. Never use a production key there.`,
      { cause },
    );
  }
}
