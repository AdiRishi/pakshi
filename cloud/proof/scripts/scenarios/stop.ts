import type { OpenProject } from "../project.ts";
import { sendVisitors } from "../visitors.ts";
import { online, type Tools } from "./scenario.ts";

/** Runs `converge` again and again. Each run dies before its next step, once it has done one. */
async function stopAfterEachStep(project: OpenProject) {
  const done: string[] = [];
  for (let run = 1; ; run += 1) {
    let steps = 0;
    try {
      const outcome = await project.converge(async (step) => {
        steps += 1;
        // Every run gets one step further than the one before.
        if (steps > run) throw new Error("The run dies here.");
        done.push(`${run}: ${step}`);
      });
      return { outcome, runs: run, steps: done.length };
    } catch (error) {
      if (!String(error).includes("The run dies here.")) throw error;
    }
  }
}

export async function stopEverywhere({ editions, runtimes, open, say }: Tools) {
  const [stopped, twice] = [open("stopped"), open("twice")];
  const [one, two] = await Promise.all([stopped.upload(editions.one), twice.upload(editions.two)]);
  stopped.want(online(one, runtimes.first));
  twice.want(online(two, runtimes.first));
  const [afterStops, both] = await Promise.all([
    stopAfterEachStep(stopped),
    Promise.all([twice.measure(), twice.measure()]),
  ]);
  say("A run that died after each step", afterStops, await (await stopped.open()).text());
  stopped.want(online(one, runtimes.second));
  const visitors = sendVisitors(stopped, "visitor");
  say("A new Runtime, with a run that died after each step", await stopAfterEachStep(stopped));
  say("What the visitors got meanwhile", await visitors());
  say(
    "Two runs at once, of which one waits",
    both.map(({ outcome, seconds }) => ({ outcome, seconds })),
  );
  say("And another one after them", await twice.measure(), (await twice.open()).status);
}
