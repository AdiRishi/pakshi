import { randomBytes } from "node:crypto";

import { bringAlong } from "@repo/cloud-projects/testing/bindings";

import { findInstallation } from "./account.ts";
import { breakStart, buildRuntime, buildSite } from "./builds.ts";
import { openFront } from "./front.ts";
import { type OpenProject, openProject } from "./project.ts";
import { changeWhilePeopleVisit } from "./scenarios/change.ts";
import { moveData } from "./scenarios/data.ts";
import { proveDomain } from "./scenarios/domain.ts";
import { useTheEdge } from "./scenarios/edge.ts";
import { upgradeAFleet } from "./scenarios/fleet.ts";
import { runInAWorker } from "./scenarios/in-a-worker.ts";
import { comeBack } from "./scenarios/offline.ts";
import { useEverything } from "./scenarios/parity.ts";
import { showPreview } from "./scenarios/preview.ts";
import { foundBy } from "./scenarios/scenario.ts";
import { stopEverywhere } from "./scenarios/stop.ts";
import { useTheBucket } from "./scenarios/uploads.ts";

const scenarios = {
  change: changeWhilePeopleVisit,
  data: moveData,
  domain: proveDomain,
  edge: useTheEdge,
  fleet: upgradeAFleet,
  offline: comeBack,
  parity: useEverything,
  preview: showPreview,
  stop: stopEverywhere,
  uploads: useTheBucket,
  worker: runInAWorker,
};

const one = await buildSite("one");
const editions = {
  one,
  "can't start": breakStart(one),
  two: await buildSite("two"),
  broken: await buildSite("broken"),
  selling: await buildSite("selling"),
};
const installation = await findInstallation();

/** Proves one thing with projects of its own, and deletes them. */
async function prove(name: string, scenario: (typeof scenarios)[keyof typeof scenarios]) {
  const say = (what: string, ...details: readonly unknown[]) =>
    console.log(`\n[${name}] ${what}`, ...details);
  const front = await openFront(name, [installation.sitesDomain, installation.studioDomain]);
  const opened: OpenProject[] = [];
  const open = (project: string) => {
    const place = { installation, passOn: front.passOn, runtime: bringAlong(runtimes.first) };
    // As on Pakshi Cloud, nobody gets a name that a deleted project had.
    const number = randomBytes(2).toString("hex");
    opened.push(openProject(place, `${name}-${project}-${number}`));
    return opened.at(-1)!;
  };
  try {
    await scenario({ installation, editions, runtimes, open, say });
  } catch (error) {
    say("FAILED", error);
  } finally {
    for (const { want } of opened) want({ state: "offline", goesAt: 1 });
    await Promise.all(opened.map(({ converge }) => converge()));
    for (const { want } of opened) want({ state: "deleted", goesAt: 1 });
    say("Deleted", await Promise.all(opened.map(({ measure }) => measure())));
    const [first] = opened;
    if (first) say("Its name stays used", await first.cloud.isNameTaken(first.project.name));
    await front.close();
  }
}

const runtimes = { first: await buildRuntime("first"), second: await buildRuntime("second") };
const front = await openFront("runtimes", []);
const withRuntime = (runtime: (typeof runtimes)["first"]) =>
  openProject({ installation, passOn: front.passOn, runtime: bringAlong(runtime) }, "nobody");
const anyone = withRuntime(runtimes.first);
// Each one stores its own.
await anyone.cloud.listRuntimes();
await withRuntime(runtimes.second).cloud.listRuntimes();

const chosen = process.argv.slice(2);
await Promise.all(
  Object.entries(scenarios)
    .filter(([name]) => !chosen.length || chosen.includes(name))
    .map(([name, scenario]) => prove(name, scenario)),
);
console.log("\nLeft in Cloudflare:", foundBy(await anyone.cloud.reconcile([])).unknown);
await front.close();
