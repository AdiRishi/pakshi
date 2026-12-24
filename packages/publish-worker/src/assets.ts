import type { BuildFile } from "@repo/release-format";

/** Adds the content-hashed files that pages from earlier releases can still request. */
export function releaseAssets(current: readonly BuildFile[], previous: readonly BuildFile[]) {
  const files = new Map<string, BuildFile>();
  for (const file of previous) {
    if (/^assets\/.+-[\w-]{8}\.[a-z0-9]+$/iu.test(file.path)) files.set(file.path, file);
  }
  for (const file of current) files.set(file.path, file);
  return [...files.values()];
}
