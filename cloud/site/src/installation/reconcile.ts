import { Refused } from "@repo/cloud-contract";
import type { Reconciled } from "@repo/cloud-projects";
import type { RecordOf } from "pakshi";

import { ignore } from "../data/refusals";
import { noteIn } from "../deeds/note";
import type { By } from "../people/save";
import { foundIn, limitTo, openPlatform } from "../platform";
import { withdraw } from "../projects/previews";
import type { Project } from "../projects/projects";
import { wantedOf } from "../projects/record";
import { site } from "../site";
import { tellLimits } from "./limits";
import { olderThanCloudflare, writeDown } from "./write-down";

export const runtimeMismatch =
  'The Runtime doesn\'t match the live release. Choose "Apply the site record" to deploy the recorded release again.';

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
  const rows = await site.system.data.previews.all();
  const { previews, ...found } = foundIn(await openPlatform().reconcile(projects));
  const hosted = new Map(previews.map(({ preview, address }) => [preview, address]));
  const otherPreviews: { project: Project; preview: string; address: string | null }[] = [];
  for (const { id, projectId, ready } of rows) {
    const project = records.get(projectId);
    const address = hosted.get(id) ?? null;
    if (project && ready && ready.address !== address)
      otherPreviews.push({ project, preview: id, address });
    hosted.delete(id);
  }
  // A claim written while the host was listing its resources belongs to a new review.
  for (const { id, preview, address } of previews) {
    const project = records.get(id);
    if (project && hosted.has(preview) && !(await site.system.data.previews.get({ id: preview })))
      otherPreviews.push({ project, preview, address });
  }
  return { ...found, otherPreviews, records };
}

/** What Cloudflare and the records don't agree about. The page has the words for each. */
export type Difference =
  | { readonly kind: "problem"; readonly why: string }
  /** Cloudflare has something without a record. Without a name, it is only what one left behind. */
  | {
      readonly kind: "unknown";
      readonly things: readonly string[];
      readonly name: string | null;
      readonly projectId: string | null;
    }
  | { readonly kind: "runtime"; readonly name: string; readonly working: boolean }
  | { readonly kind: "missing"; readonly name: string; readonly things: readonly string[] }
  | {
      readonly kind: "behind";
      readonly name: string;
      /** The platform's own number of what visitors get, or `null` for no site. */
      readonly release: number | null;
      readonly goesAt: Date | null;
    }
  | { readonly kind: "preview"; readonly name: string; readonly address: string | null };

/** One line for each project without a record, because each leaves about ten things. */
function describeUnknown(unknown: Reconciled["unknown"]): readonly Difference[] {
  // The mark that it is online only has its name, which its scripts have too.
  const owners = new Map(unknown.flatMap(({ name, owner }) => (owner ? [[name, owner]] : [])));
  const byProject = Map.groupBy(unknown, ({ name, owner }) => owner ?? owners.get(name) ?? "");
  return Array.from(byProject, ([projectId, things]) => ({
    kind: "unknown",
    things: things.map(({ kind, name }) => `${kind} ${name}`),
    name: things.find(({ kind }) => kind === "site" || kind === "placeholder")?.name ?? null,
    projectId: projectId || null,
  }));
}

export async function findDifferences(): Promise<readonly Difference[]> {
  const { problems, unknown, missing, mismatched, behind, otherPreviews, records } =
    await compare();
  return [
    ...problems.map((why): Difference => ({ kind: "problem", why })),
    ...describeUnknown(unknown),
    ...missing.map(({ name, things }): Difference => ({ kind: "missing", name, things })),
    ...mismatched.map(({ id, name }): Difference => ({
      kind: "runtime",
      name,
      working: records.get(id)?.run !== null,
    })),
    ...behind.map(({ name, seen: { live, goesAt } }): Difference => ({
      kind: "behind",
      name,
      release: live?.release ?? null,
      goesAt: goesAt === null ? null : new Date(goesAt),
    })),
    ...otherPreviews.map(({ project, address }): Difference => ({
      kind: "preview",
      name: project.name,
      address,
    })),
  ];
}

export async function markDifferences() {
  const [{ missing, mismatched, behind, otherPreviews, records }] = await Promise.all([
    compare(),
    tellLimits(),
  ]);
  const troubles = new Map([
    ...behind.map(({ id }) => [id, olderThanCloudflare] as const),
    ...mismatched.map(({ id }) => [id, runtimeMismatch] as const),
    ...missing.map(
      ({ id, things }) =>
        [
          id,
          `Something this site needs is missing on Cloudflare: ${things.join(", ")}. "Apply the site record" creates what is missing. It doesn't bring back lost data.`,
        ] as const,
    ),
  ]);
  for (const { project, preview } of otherPreviews) await withdraw(project, preview);
  for (const { id, version, run, trouble: before } of records.values()) {
    const trouble = run === null && before === null ? troubles.get(id) : undefined;
    if (trouble === undefined) continue;
    await site.system.data.projects
      .update(
        id,
        { trouble },
        // Something can have happened to it since the look at its record.
        { if: { version } },
      )
      .catch(ignore("condition"));
  }
}

/** Writes down what visitors get, for every project whose record says something else. */
export async function writeDownAll({ actor }: By) {
  await site.system.batch((data) => noteIn(data, actor, { what: "records.repaired" }));
  const { behind } = await compare();
  const problems: { readonly name: string; readonly why: string }[] = [];
  for (const { id, name, seen } of behind)
    try {
      await writeDown({ id, name }, seen);
    } catch (error) {
      if (!(error instanceof Refused)) throw error;
      problems.push({ name, why: error.reason });
    }
  return { done: behind.length - problems.length, problems };
}
