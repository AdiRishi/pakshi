import { NotNow, Refused } from "@repo/cloud-contract";
import type { Reconciled, Seen } from "@repo/cloud-projects";
import { refused } from "pakshi";

import { foundIn, limitTo, openPlatform } from "../platform";
import { wantedOf } from "../projects/record";
import { site } from "../site";
import { olderThanCloudflare, writeDown } from "./take-over";

/** What Cloudflare and the records don't agree about. It changes nothing. */
async function compare() {
  const projects = [];
  const versions = new Map<string, string>();
  for await (const project of site.data.projects.all({
    include: { wantedBuild: true, mainDomain: true },
  })) {
    projects.push({ id: project.id, name: project.name, wanted: wantedOf(project) });
    versions.set(project.id, project.version);
  }
  await limitTo(20, "compare", "all projects");
  return { ...foundIn(await openPlatform().reconcile(projects)), versions };
}

interface Difference {
  readonly what: string;
  readonly things?: string;
  readonly project?: string;
  readonly projectId?: string;
}

/** One line for each project without a record, because each leaves about ten things. */
function describeUnknown(unknown: Reconciled["unknown"]) {
  // The clock knows a project only by its name, which its scripts have too.
  const owners = new Map(unknown.flatMap(({ name, owner }) => (owner ? [[name, owner]] : [])));
  const byProject = Map.groupBy(unknown, ({ name, owner }) => owner ?? owners.get(name) ?? "");
  return Array.from(byProject, ([projectId, things]): Difference => {
    const site = things.find(({ kind }) => kind === "site" || kind === "placeholder");
    return {
      what: "No project has it",
      things: things.map(({ kind, name }) => `${kind} ${name}`).join(", "),
      ...(site && { project: site.name }),
      ...(projectId && { projectId }),
    };
  });
}

const describeSeen = ({ live, goesAt }: Seen) =>
  live
    ? `Visitors get release ${live.release}`
    : `Visitors get no site${goesAt === null ? "" : `, and its data goes on ${new Date(goesAt).toISOString().slice(0, 10)}`}`;

export async function reportDifferences(): Promise<readonly Difference[]> {
  try {
    const { unknown, missing, behind } = await compare();
    return [
      ...describeUnknown(unknown),
      ...missing.map(({ id, name, things }) => ({
        what: "Missing in Cloudflare",
        things: things.join(", "),
        project: name,
        projectId: id,
      })),
      ...behind.map(({ id, name, seen }) => ({
        what: "Its record says something else",
        things: describeSeen(seen),
        project: name,
        projectId: id,
      })),
    ];
  } catch (error) {
    if (error instanceof NotNow || error instanceof Refused) return [{ what: error.reason }];
    throw error;
  }
}

/** Puts each project that isn't as its record says on Studio's first page, where its buttons are. */
export async function markDifferences() {
  const { missing, behind, versions } = await compare();
  const troubles = [
    ...behind.map(({ id }) => ({ id, trouble: olderThanCloudflare })),
    ...missing.map(({ id, things }) => ({
      id,
      trouble: `Cloudflare doesn't have its ${things.join(", ")}. "Make Cloudflare as the record says" makes them again, without the data that was there.`,
    })),
  ];
  for (const { id, trouble } of troubles)
    try {
      // Something can have happened to it since the look at its record.
      const same = { run: null, trouble: null, version: versions.get(id) ?? "" };
      await site.data.projects.update(id, { trouble }, { if: same });
    } catch (error) {
      if (!refused(error, "condition")) throw error;
    }
}

/** Writes down what visitors get, for every project whose record says something else. */
export async function takeOverAll() {
  const { behind } = await compare();
  const problems: string[] = [];
  for (const { id, name, seen } of behind)
    try {
      await writeDown({ id }, seen);
    } catch (error) {
      if (!(error instanceof Refused)) throw error;
      problems.push(`${name}: ${error.reason}`);
    }
  return { done: behind.length - problems.length, problems };
}
