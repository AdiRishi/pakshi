import { expect, it } from "vitest";

import { buildOf, openWalks } from "./project.ts";

const hostname = "www.walks.example";
const key = `domain:${hostname}`;

it("connects a customer's domain once its owner has proven that it is theirs", async () => {
  const walks = await openWalks();
  const { cloud, project, account } = walks;
  await walks.deploy(buildOf("one"));

  const asked = await cloud.setDomain(project, hostname);
  if (asked.status !== "done") throw new Error(asked.reason);
  expect(asked).toMatchObject({ state: "unproven" });
  const { proof, address } = asked.records;
  expect(proof).toMatchObject({ type: "TXT", name: "_pakshi.www.walks.example" });
  expect(address).toEqual({ type: "CNAME", name: hostname, value: "walks.sites.example" });
  expect([account.hostnames.size, account.directory.has(key)]).toEqual([0, false]);

  account.texts.set(proof.name, proof.value);
  expect(await cloud.setDomain(project, hostname)).toMatchObject({ state: "waiting" });
  expect(account.directory.get(key)?.value).toBe("walks");
  // Their DNS leads here by now, and Cloudflare has made the certificate.
  for (const found of account.hostnames.values()) found.status = "active";
  expect(await cloud.setDomain(project, hostname)).toMatchObject({ state: "ready" });
  expect(account.hostnames.size).toBe(1);

  expect(await cloud.removeDomain(project, hostname)).toEqual({ status: "done", found: true });
  expect([account.hostnames.size, account.directory.has(key)]).toEqual([0, false]);
  expect(await cloud.removeDomain(project, hostname)).toEqual({ status: "done", found: false });
});

it("never lets a project have another one's domain", async () => {
  const walks = await openWalks();
  const { account } = walks;
  await walks.deploy(buildOf("one"));
  const asked = await walks.cloud.setDomain(walks.project, hostname);
  if (asked.status !== "done") throw new Error(asked.reason);
  const { proof } = asked.records;
  account.texts.set(proof.name, proof.value);

  // Another project shows the same record, which proves nothing for it.
  const songs = await openWalks(account, "songs-id", "songs");
  await songs.deploy(buildOf("songs"));
  expect(await songs.cloud.setDomain(songs.project, hostname)).toMatchObject({
    state: "unproven",
  });
  await walks.cloud.setDomain(walks.project, hostname);
  expect(await songs.cloud.setDomain(songs.project, hostname)).toMatchObject({
    status: "refused",
  });
  expect(await songs.cloud.removeDomain(songs.project, hostname)).toMatchObject({ found: false });

  songs.want({ state: "deleted" });
  await songs.converge();
  expect(account.directory.get(key)?.value).toBe("walks");
  walks.want({ state: "deleted" });
  await walks.converge();
  expect([account.hostnames.size, account.directory.has(key)]).toEqual([0, false]);
});

it.each(["walks.sites.example", "sites.example", "a.studio.example", "https://walks.example", "x"])(
  "refuses %s as a domain",
  async (name) => {
    const walks = await openWalks();
    await walks.deploy(buildOf("one"));
    expect(await walks.cloud.setDomain(walks.project, name)).toMatchObject({ status: "refused" });
  },
);
