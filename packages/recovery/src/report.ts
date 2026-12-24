import type { readDeployment } from "./index.ts";

/** Exits with 2 if files are missing, so a script can tell this from a backup that failed. */
export function printReport(report: Awaited<ReturnType<typeof readDeployment>>) {
  console.log(JSON.stringify(report));
  if (!("missing" in report) || !report.missing.length) return;
  console.error(
    `The archive is incomplete. The site's records need these files, but its bucket did not have them:\n${report.missing.join("\n")}`,
  );
  process.exitCode = 2;
}
