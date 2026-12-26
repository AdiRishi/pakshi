import { setTimeout } from "node:timers/promises";

import { online, type Tools, until } from "./scenario.ts";

/** A workflow wakes up while its site is offline, and goes on when the site is back. */
export async function comeBack({ editions, runtimes, open, say }: Tools) {
  const project = open("site");
  const wanted = online(await project.upload(editions.one), runtimes.first);
  project.want(wanted);
  await project.measure();
  await project.post("long workflow", "asleep");
  const hasFirst = await until(project.bookings, (names) => names.includes("asleep, first"));
  say("The first step", hasFirst.isRight);

  project.want({ state: "offline", goesAt: null });
  say("Offline", (await project.measure()).outcome, (await project.open()).status);
  // Its job of every minute ran until now, and has to wait with the site.
  const lastRun = () =>
    project.query("SELECT last_at FROM pakshi_schedules WHERE name = 'site.every-minute'");
  const before = await lastRun();
  // Cloudflare keeps a run in memory for a while, with the code that it had. After five minutes it
  // has to start the run again, which finds the site offline.
  await setTimeout(340_000);
  say("While it is offline", await project.query('SELECT "name:text" FROM records_bookings'));
  say("The job of every minute", before, await lastRun());
  project.want(wanted);
  say("Online again", (await project.measure()).outcome);
  await setTimeout(65_000);
  say("The job of every minute again", await lastRun());
  const hasSecond = await until(project.bookings, (names) => names.includes("asleep, second"));
  say("The second step of the same run", hasSecond.isRight, hasSecond.seconds);
}
