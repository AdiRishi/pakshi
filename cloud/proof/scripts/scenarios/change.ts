import { sendVisitors } from "../visitors.ts";
import { online, type Tools } from "./scenario.ts";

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

  const [walksTwo, walksBroken] = [
    await walks.upload(editions.two),
    await walks.upload(editions.broken),
  ];
  const stop = sendVisitors(walks, "visitor");
  try {
    walks.want(online(walksTwo, runtimes.first));
    say("The second deployment", await walks.measure());
    walks.want(online(walksBroken, runtimes.first));
    say("A broken build", await walks.measure());
    walks.want(online(walksOne, runtimes.first));
    say("A rollback", await walks.measure());
    walks.want(online(walksOne, runtimes.second));
    say("A new Runtime", await walks.measure());
  } finally {
    say("What the visitors got", await stop());
  }
  say("Songs has no booking of walks", await songs.bookings());
}
