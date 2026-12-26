import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { setTimeout } from "node:timers/promises";

import { backUp, fillSite, openBackup } from "@repo/deploy";
import * as Effect from "effect/Effect";

import { onComputer } from "../on-computer.ts";
import type { OpenProject } from "../project.ts";
import { sendVisitors } from "../visitors.ts";
import { foundBy, online, type Tools, until } from "./scenario.ts";

/** What `pakshi backup` does. */
async function copy({ cloud, project, passOn, openRuntime }: OpenProject, folder: string) {
  const { release, secrets } = foundBy(await cloud.planBackup(project));
  const runtime = await openRuntime("backup");
  const from = { account: "Pakshi Cloud", site: project.name, release, secrets };
  const exportTo = (path: string, bookmark: string) =>
    Effect.promise(async () => {
      const outcome = await cloud.exportDatabase(project, bookmark);
      if (outcome.status === "later") return false;
      const bytes = await new Response(foundBy(outcome).body).arrayBuffer();
      await writeFile(path, new Uint8Array(bytes), { mode: 0o600 });
      return true;
    });
  const { id, files } = await onComputer(backUp({ from, runtime, exportTo }, folder), passOn);
  return { id, files };
}

/** Takes the records to the state that a bookmark names, and gives the bookmark of the one before. */
async function takeBack({ cloud, project }: OpenProject, at: Date, bookmark: string) {
  let before = "";
  const outcome = await cloud.rewind(project, {
    id: crypto.randomUUID(),
    at,
    bookmark,
    note: async (wayBack) => void (before = wayBack),
    report: async () => {},
  });
  return { outcome, before };
}

/** Copies a project that people use, makes another one of the copy, and takes records back. */
export async function moveData({ editions, runtimes, open, say }: Tools) {
  const [walks, moved] = [open("walks"), open("moved")];
  const [build, movedBuild] = await Promise.all([
    walks.upload(editions.one),
    moved.upload(editions.one),
  ]);
  walks.want(online(build, runtimes.first));
  await walks.measure();
  await walks.post("book", "before the copy");

  const parent = await mkdtemp(join(tmpdir(), "pakshi-proof-"));
  try {
    const folder = join(parent, "copy");
    const visitors = sendVisitors(walks, "visitor");
    const { id, files } = await copy(walks, folder);
    say("A backup while people read and book", { files }, await visitors());

    const { version } = runtimes.first;
    moved.want({
      state: "restoring",
      build: movedBuild,
      runtime: version,
      backup: id,
      visitors: "western-europe",
    });
    say("Ready for the backup", (await moved.measure()).outcome, (await moved.open()).status);
    const runtime = await moved.openRuntime("restore");
    const source = await walks.openRuntime("backup");
    await onComputer(
      Effect.flatMap(openBackup(folder), (backup) =>
        Effect.flatMap(source.erased, (erased) => fillSite(runtime, backup, erased)),
      ),
      moved.passOn,
    );
    moved.want(online(movedBuild, runtimes.first));
    say("Online with the data", (await moved.measure()).outcome);
    say("It has the booking", (await moved.bookings()).includes("before the copy"));
  } finally {
    await rm(parent, { recursive: true });
  }

  const at = new Date();
  await setTimeout(5000);
  await walks.post("book", "a mistake");
  const { answer: moment, seconds } = await until(
    () => walks.cloud.findMoment(walks.project, at),
    // Cloudflare has no history of a very new object.
    ({ status }) => status === "done",
  );
  say("Cloudflare knows the moment after", seconds);
  const back = await takeBack(walks, at, foundBy(moment).bookmark);
  say("The records of that moment", back.outcome, {
    hasMistake: (await walks.bookings()).includes("a mistake"),
  });
  const undone = await takeBack(walks, new Date(), back.before);
  say("Those from before the rewind", undone.outcome, {
    hasMistake: (await walks.bookings()).includes("a mistake"),
  });
}
