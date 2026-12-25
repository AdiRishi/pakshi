import { query } from "../account.ts";
import { foundBy, online, type Tools, until } from "./scenario.ts";

const titleOf = (page: string) => /<h1>(.*?)<\/h1>/su.exec(page)?.[1];

/** A build beside the live site shows its data, and changes nothing. */
export async function showPreview({ installation, editions, runtimes, open, say }: Tools) {
  const project = open("site");
  const { cloud, project: record, passOn, count } = project;
  const [one, two] = [await project.upload(editions.one), await project.upload(editions.two)];
  // The Cloud site has a record of each preview, and the proof needs none.
  const nothing = { claim: async () => {}, note: async () => {} };
  const put = (build: string) => cloud.putPreview(record, build, nothing);
  say("Before the first deployment", await put(two));
  project.want(online(one, runtimes.first));
  say("The first deployment", await project.measure());
  await project.post("book", "on the live site");

  const first = await count(() => put(two));
  say("A preview", first);
  const { address } = foundBy(first.outcome);
  const visit = async (path: string, init?: RequestInit) => {
    const answer = await passOn(address + path, init);
    const text = await answer.text();
    return { status: answer.status, leadsTo: answer.headers.get("Location"), text, answer };
  };
  const page = await visit("/");
  say("Its page", titleOf(page.text), {
    bar: page.text.includes("Nothing is saved, sent or paid here"),
    robots: page.answer.headers.get("X-Robots-Tag"),
  });
  say("The live page", titleOf(await (await project.open()).text()));

  const readSaved = async () => {
    const database = `${installation.prefix}-${record.id}`;
    const tables = ["records_bookings", "pakshi_jobs_saved", "pakshi_limits", "accounts"];
    const counts = tables.map((table) => `(SELECT count(*) FROM ${table}) AS ${table}`);
    return query(database, `SELECT ${counts.join(", ")}`);
  };
  say("Saved before", await readSaved());
  const post = { method: "POST" };
  for (const what of ["book", "email", "workflow"]) {
    const { status, leadsTo } = await visit(`/try?do=${what}&name=never`, post);
    say(`Somebody tries to ${what}`, status, leadsTo);
  }
  for (const path of ["/pakshi/sign-in", "/pakshi/webhooks/stripe", "/pakshi/handle"]) {
    const { status, leadsTo } = await visit(path, post);
    say(`Somebody sends something to ${path}`, status, leadsTo);
  }
  say("Saved after", await readSaved());
  say("What it can read", (await visit("/try")).text);
  say("A booking on the live site", (await project.post("book", "later")).status);

  say("Another build a moment later", await count(() => put(one)));
  say("Its page", titleOf((await visit("/")).text));
  say("Its end", await count(() => cloud.endPreview(record)));
  const isGone = await until(
    async () => (await visit("/")).status,
    (status) => status === 404,
  );
  say("Nobody finds it any more", isGone.isRight, isGone.seconds);

  await put(two);
  project.want({ state: "offline", goesAt: null });
  say("Offline", (await project.measure()).steps);
}
