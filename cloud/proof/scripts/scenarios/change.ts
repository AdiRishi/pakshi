import { setTimeout } from "node:timers/promises";

import { sendVisitors } from "../visitors.ts";
import { foundBy, online, type Tools } from "./scenario.ts";

/** Two projects are deployed, and one is changed while people read and book. */
export async function changeWhilePeopleVisit({ editions, runtimes, open, say }: Tools) {
  const [walks, songs] = [open("walks"), open("songs")];
  const [walksOne, songsOne] = await Promise.all([
    walks.upload(editions.one),
    songs.upload(editions.one),
  ]);
  walks.want(online(walksOne, runtimes.first));
  songs.want(online(songsOne, runtimes.first));
  say("Two first deployments at once", await Promise.all([walks.measure(), songs.measure()]));

  const [walksTwo, walksBroken, walksCantStart] = [
    await walks.upload(editions.two),
    await walks.upload(editions.broken),
    await walks.upload(editions["can't start"]),
  ];
  const { cloud, project } = walks;
  const secret = { name: "CRM_KEY", value: "a", reader: "site" } as const;
  const stop = sendVisitors(walks, "visitor");
  try {
    walks.want(online(walksTwo, runtimes.first));
    const deployment = walks.measure();
    await setTimeout(2000);
    say("A secret during a deployment", await cloud.setSecret(project, secret));
    say("The second deployment", await deployment);
    say("The secret after it", await cloud.setSecret(project, secret));
    walks.want(online(walksBroken, runtimes.first));
    say("A broken build", await walks.measure());
    walks.want(online(walksCantStart, runtimes.first));
    say("A build that can't start", (await walks.measure()).outcome);
    walks.want(online(walksOne, runtimes.first));
    say("A rollback", await walks.measure());
    walks.want(online(walksOne, runtimes.second));
    say("A new Runtime", await walks.measure());
  } finally {
    say("What the visitors got", await stop());
  }
  say("The secret is still there", foundBy(await cloud.listSecrets(project)).site);
  say("Songs has no booking of walks", await songs.bookings());
}
