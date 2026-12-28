import { expect, it } from "vitest";

import { buildOf, foundBy, openWalks } from "./project.ts";

const hostname = "www.walks.example";
const domain = { hostname, proof: "of-walks" };
const key = `domain:${hostname}`;

it("connects a customer's domain once its owner has proven that it is theirs", async () => {
  const walks = await openWalks();
  const { cloud, project, account } = walks;
  await walks.deploy(buildOf("one"));

  const asked = foundBy(await cloud.setDomain(project, domain));
  expect(asked).toMatchObject({ state: "unproven" });
  const { proof, address } = asked.records;
  expect(proof).toMatchObject({ type: "TXT", name: "_pakshi.www.walks.example" });
  expect(address).toEqual({ type: "CNAME", name: hostname, value: "walks.sites.example" });
  expect([account.hostnames.size, account.directory.has(key)]).toEqual([0, false]);

  account.texts.set(proof.name, proof.value);
  expect(await cloud.setDomain(project, domain)).toMatchObject({ state: "waiting" });
  expect(account.directory.get(key)).toBe("walks");
  // Their DNS leads here by now, and Cloudflare has made the certificate.
  for (const found of account.hostnames.values()) found.status = "active";
  expect(await cloud.setDomain(project, domain)).toMatchObject({ state: "ready" });
  expect(account.hostnames.size).toBe(1);

  expect(await cloud.removeDomain(project, hostname)).toEqual({ status: "done", found: true });
  expect([account.hostnames.size, account.directory.has(key)]).toEqual([0, false]);
  expect(await cloud.removeDomain(project, hostname)).toEqual({ status: "done", found: false });
});

it("never lets a project have another one's domain", async () => {
  const walks = await openWalks();
  const { account } = walks;
  await walks.deploy(buildOf("one"));
  await walks.connect(hostname);

  const songs = await openWalks(account, "songs-id", "songs");
  await songs.deploy(buildOf("songs"));
  expect(await songs.connect(hostname)).toMatchObject({ status: "refused" });
  expect(await songs.cloud.removeDomain(songs.project, hostname)).toMatchObject({ found: false });

  await songs.wantGone();
  await songs.converge();
  expect(account.directory.get(key)).toBe("walks");
  await walks.wantGone();
  await walks.converge();
  expect([account.hostnames.size, account.directory.has(key)]).toEqual([0, false]);
});

it("takes the record of one project as a proof for no other", async () => {
  const walks = await openWalks();
  const songs = await openWalks(walks.account, "songs-id", "songs");
  const { records } = foundBy(await walks.cloud.domainRecords(walks.project, domain));
  walks.account.texts.set(records.proof.name, records.proof.value);
  await songs.deploy(buildOf("songs"));
  expect(await songs.cloud.setDomain(songs.project, { hostname, proof: "of-songs" })).toMatchObject(
    { state: "unproven" },
  );
});

it("never gives a domain to another project with the same name", async () => {
  // The Cloud site can forget a project when it is restored.
  const forgotten = await openWalks();
  expect(await forgotten.connect(hostname)).toMatchObject({ status: "refused" });
  await forgotten.deploy(buildOf("one"));
  await forgotten.connect(hostname);
  const later = await openWalks(forgotten.account, "later-id");
  expect(await later.cloud.removeDomain(later.project, hostname)).toMatchObject({ found: false });
  expect(await later.connect(hostname)).toMatchObject({ status: "refused" });
  expect(forgotten.account.directory.get(key)).toBe("walks");
});

it("takes ten domains for a project", async () => {
  const walks = await openWalks();
  await walks.deploy(buildOf("one"));
  const nameOf = (index: number) => `${index}.walks.example`;
  for (let index = 1; index <= 10; index += 1) await walks.connect(nameOf(index));
  expect(await walks.connect(nameOf(11))).toEqual({
    status: "refused",
    reason: expect.stringContaining("takes 10"),
  });
  expect(await walks.connect(nameOf(10))).toMatchObject({ state: "waiting" });
  await walks.cloud.removeDomain(walks.project, nameOf(1));
  expect(await walks.connect(nameOf(11))).toMatchObject({ state: "waiting" });
});

it.each([
  "walks.sites.example",
  "sites.example",
  "walks--studio.sites.example",
  "pakshi.sites.example",
  "https://walks.example",
  "x",
])("refuses %s as a domain", async (name) => {
  const { cloud, project } = await openWalks();
  expect(await cloud.domainRecords(project, { hostname: name, proof: "of-walks" })).toMatchObject({
    status: "refused",
  });
});

it("frees a domain slot after an interrupted removal even if another project took the name", async () => {
  const walks = await openWalks();
  const { account, project } = walks;
  foundBy(await walks.deploy(buildOf("walks")));
  foundBy(await walks.connect(hostname));
  for (let index = 1; index < 10; index++) foundBy(await walks.connect(`${index}.walks.example`));

  const interrupted = walks.cloudWith(async (input, init) => {
    const request = new Request(input, init);
    const key = new URL(request.url).searchParams.get("key");
    if (request.method === "DELETE" && key === `projects/${project.id}/domains/${hostname}`)
      return new Response("Unavailable", { status: 503 });
    return account.fetch(request);
  });
  expect(await interrupted.removeDomain(project, hostname)).toMatchObject({ status: "later" });

  const songs = await openWalks(account, "songs-id", "songs");
  foundBy(await songs.deploy(buildOf("songs")));
  foundBy(await songs.connect(hostname));
  expect(await walks.cloud.removeDomain(project, hostname)).toMatchObject({ found: false });
  expect(await walks.connect("new.walks.example")).toMatchObject({ state: "waiting" });
  expect(account.directory.get(key)).toBe("songs");
});
