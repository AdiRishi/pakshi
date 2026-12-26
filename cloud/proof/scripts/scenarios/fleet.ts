import { foundBy, online, type Tools } from "./scenario.ts";

const projects = 20;
const atOnce = 4;

/** Does something for each of some things, a few at a time, and gives the answers in their order. */
async function inGroups<Item, Answer>(
  items: readonly Item[],
  work: (item: Item) => Promise<Answer>,
) {
  const answers: Answer[] = [];
  for (let at = 0; at < items.length; at += atOnce)
    answers.push(...(await Promise.all(items.slice(at, at + atOnce).map(work))));
  return answers;
}

const secondsOf = (runs: readonly { readonly seconds: string }[]) => {
  const all = runs.map(({ seconds }) => Number(seconds)).toSorted((a, b) => a - b);
  return { fastest: all[0], median: all[Math.floor(all.length / 2)], slowest: all.at(-1) };
};

/**
 * Twenty projects get a new version of the Runtime. One of them had a secret for its Runtime before
 * its first deployment, so its class of objects came over a script without one.
 */
export async function upgradeAFleet({ editions, runtimes, open, say }: Tools) {
  const early = open("early");
  const secret = { name: "PROVIDER_KEY", value: "a", reader: "runtime" } as const;
  say(
    "A secret for the Runtime before the first deployment",
    await early.cloud.setSecret(early.project, secret),
  );
  const fleet = [early, ...Array.from({ length: projects - 1 }, (_, number) => open(`p${number}`))];

  const start = Date.now();
  const first = await inGroups(fleet, async (project) => {
    project.want(online(await project.upload(editions.one), runtimes.first));
    return project.measure();
  });
  say(`${projects} first deployments, ${atOnce} at a time`, {
    seconds: Math.round((Date.now() - start) / 1000),
    each: secondsOf(first),
    states: first.map(({ outcome }) => ("state" in outcome ? outcome.state : outcome.status)),
  });
  say(
    "The early one kept its secret",
    foundBy(await early.cloud.listSecrets(early.project)).runtime,
  );
  await Promise.all(fleet.map((project) => project.post("book", "before the upgrade")));

  const began = Date.now();
  const second = await inGroups(fleet, async (project) => {
    project.want(online(await project.upload(editions.one), runtimes.second));
    return project.measure();
  });
  const pages = await Promise.all(fleet.map(async (project) => (await project.open()).status));
  const kept = await Promise.all(fleet.map(async (project) => (await project.bookings()).length));
  say(`${projects} projects on a new Runtime, ${atOnce} at a time`, {
    seconds: Math.round((Date.now() - began) / 1000),
    each: secondsOf(second),
    states: second.map(({ outcome }) => ("state" in outcome ? outcome.state : outcome.status)),
    pages,
    bookingsKept: kept,
  });
}
