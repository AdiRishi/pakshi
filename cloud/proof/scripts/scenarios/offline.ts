import { setTimeout } from "node:timers/promises";

import { query } from "../account.ts";
import { online, type Tools, until } from "./scenario.ts";

/** A workflow wakes up while its site is offline, and goes on when the site is back. */
export async function comeBack({ installation, editions, runtimes, open, say }: Tools) {
  const project = open("site");
  const wanted = online(await project.upload(editions.one), runtimes.first);
  project.want(wanted);
  await project.measure();
  await project.post("long workflow", "asleep");
  const hasFirst = await until(project.bookings, (names) => names.includes("asleep, first"));
  say("The first step", hasFirst.isRight);

  project.want({ state: "offline", goesAt: null });
  say("Offline", (await project.measure()).outcome, (await project.open()).status);
  // Cloudflare keeps a run in memory for a while, with the code that it had. After five minutes it
  // has to start the run again, which finds the site offline.
  await setTimeout(340_000);
  const database = `${installation.prefix}-${project.project.id}`;
  say(
    "While it is offline",
    await query(database, 'SELECT "name:text" AS name FROM records_bookings'),
  );
  project.want(wanted);
  say("Online again", (await project.measure()).outcome);
  const hasSecond = await until(project.bookings, (names) => names.includes("asleep, second"));
  say("The second step of the same run", hasSecond.isRight, hasSecond.seconds);
}
