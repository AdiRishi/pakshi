import { NotNow, Refused } from "@repo/cloud-contract";
import type { Reconciled, Seen } from "@repo/cloud-projects";
import { type RecordOf, refused } from "pakshi";

import { foundIn, limitTo, openPlatform } from "../platform";
import { previewIsOver } from "../projects/previews";
import { wantedOf } from "../projects/record";
import { site } from "../site";
import { olderThanCloudflare, writeDown } from "./write-down";

/** What Cloudflare and the records don't agree about. It changes nothing. */
async function compare() {
  const projects = [];
  const records = new Map<string, RecordOf<typeof site.system.data.projects>>();
  for await (const project of site.system.data.projects.all({
    include: { wantedBuild: true, mainDomain: true },
  })) {
    projects.push({ id: project.id, name: project.name, wanted: wantedOf(project) });
    records.set(project.id, project);
  }
  await limitTo(20, "compare", "all projects");
  const { previews, ...found } = foundIn(await openPlatform().reconcile(projects));
  const addresses = new Map(previews.map(({ id, address }) => [id, address]));
  /** Projects with a preview that their record doesn't know, or without the one that it names. */
  const otherPreviews = [...records.values()].flatMap(
    ({ id, name, previewAddress, previewUntil }) => {
      const address = addresses.get(id) ?? null;
      // Without an address, somebody makes it now.
      const isNew = previewAddress === null && previewUntil !== null && previewUntil > site.now();
      return address === previewAddress || isNew ? [] : [{ id, name, address }];
    },
  );
  return { ...found, otherPreviews, records };
}

interface Difference {
  readonly what: string;
  readonly things?: string;
  readonly project?: string;
  readonly projectId?: string;
}

/** One line for each project without a record, because each leaves about ten things. */
function describeUnknown(unknown: Reconciled["unknown"]) {
  // The mark that it is online only has its name, which its scripts have too.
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
    const { problems, unknown, missing, behind, otherPreviews } = await compare();
    return [
      ...problems.map((what) => ({ what })),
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
      ...otherPreviews.map(({ id, name, address }) => ({
        what: "Its record has another preview",
        things: address ?? "None",
        project: name,
        projectId: id,
      })),
    ];
  } catch (error) {
    if (error instanceof NotNow || error instanceof Refused) return [{ what: error.reason }];
    throw error;
  }
}

/**
 * Puts each project that isn't as its record says on Studio's first page, where its buttons are. A
 * preview that its record doesn't know ends, because nobody could end it, and it reads live data.
 */
export async function markDifferences() {
  const { missing, behind, otherPreviews, records } = await compare();
  const troubles = new Map([
    ...behind.map(({ id }) => [id, olderThanCloudflare] as const),
    ...missing.map(
      ({ id, things }) =>
        [
          id,
          `Cloudflare doesn't have its ${things.join(", ")}. "Make Cloudflare as the record says" makes them again, without the data that was there.`,
        ] as const,
    ),
  ]);
  const others = new Set(otherPreviews.map(({ id }) => id));
  for (const { id, version, run, trouble: before } of records.values()) {
    const trouble = run === null && before === null ? troubles.get(id) : undefined;
    const isOther = others.has(id);
    if (trouble === undefined && !isOther) continue;
    try {
      await site.system.data.projects.update(
        id,
        { ...(trouble !== undefined && { trouble }), ...(isOther && previewIsOver()) },
        // Something can have happened to it since the look at its record.
        { if: { version } },
      );
    } catch (error) {
      if (!refused(error, "condition")) throw error;
    }
  }
}

/** Writes down what visitors get, for every project whose record says something else. */
export async function writeDownAll() {
  const { behind } = await compare();
  const problems: string[] = [];
  for (const { id, name, seen } of behind)
    try {
      await writeDown({ id, name }, seen);
    } catch (error) {
      if (!(error instanceof Refused)) throw error;
      problems.push(`${name}: ${error.reason}`);
    }
  return { done: behind.length - problems.length, problems };
}
