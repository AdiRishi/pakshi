import { foundIn, limitTo, openPlatform } from "../platform";
import type { Project } from "./projects";

/** Cloudflare looks through the log of the whole account for each. */
async function limitReading({ id }: Pick<Project, "id">) {
  await limitTo(20, "log", id, "minute");
  await limitTo(300, "log", id);
}

/** What `pakshi failures` shows, the newest first. */
export async function readFailures(project: Project, most: number) {
  await limitReading(project);
  const { failures, total, hours } = foundIn(await openPlatform().findFailures(project, most));
  return { failures, total, hours };
}

/** All lines about one request or one job, the first one first. */
export async function readRequest(project: Project, request: string) {
  await limitReading(project);
  const { lines } = foundIn(await openPlatform().findRequest(project, request));
  return { lines };
}
