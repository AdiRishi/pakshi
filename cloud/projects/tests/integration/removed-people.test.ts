import { expect, it } from "vitest";

import { fakeCloud } from "../fake-cloud.ts";
import { buildOf, foundBy, openWalks } from "../project.ts";

it("closes the doors of whoever was removed, and leaves those of others open", async () => {
  const walks = await openWalks();
  const { cloud, project, account } = walks;
  await walks.deploy(buildOf("one"));
  const [theirs, colleagues] = [
    foundBy(await cloud.openDoor(project, "backup", ["ann"])),
    foundBy(await cloud.openDoor(project, "backup", ["tom"])),
  ];
  const statusOf = async ({ headers }: typeof theirs) =>
    (await walks.askRuntime("/deploy/backup", { headers })).status;
  expect([await statusOf(theirs), await statusOf(colleagues)]).toEqual([200, 200]);

  for (const database of account.databases.values())
    database.owners = ["ann@acme.example", "tom@acme.example"];
  const ann = { accounts: ["ann"], emails: ["ann@acme.example"] };
  expect(await cloud.removePeople(project, ann)).toMatchObject({
    status: "done",
    removed: ["ann@acme.example"],
    hasOwner: true,
  });
  expect([await statusOf(theirs), await statusOf(colleagues)]).toEqual([404, 200]);
  expect(await cloud.removePeople(project, ann)).toMatchObject({ status: "done", removed: [] });
});

it("has nobody to remove from a project that was never deployed", async () => {
  const { cloud, project } = await openWalks(fakeCloud(), "new-id", "unpublished");
  const ann = { accounts: ["ann"], emails: ["ann@acme.example"] };
  expect(await cloud.removePeople(project, ann)).toMatchObject({ status: "done", hasOwner: true });
});

it("revokes backup access while staff removal waits for the Runtime and leaves other projects alone", async () => {
  const walks = await openWalks();
  const songs = await openWalks(walks.account, "songs-id", "songs");
  const { cloud, account, project } = walks;
  foundBy(await walks.deploy(buildOf("walks")));
  foundBy(await songs.deploy(buildOf("songs")));
  const ann = { accounts: ["ann"], emails: ["ann@acme.example"] };
  for (const database of account.databases.values()) database.owners = ann.emails;
  const walksKey = foundBy(await cloud.openDoor(project, "backup", ["ann"]));
  const songsKey = foundBy(await cloud.openDoor(songs.project, "backup", ["ann"]));
  const backup = async (site: typeof walks, { headers }: typeof walksKey) =>
    (await site.askRuntime("/deploy/backup", { headers })).status;
  expect(await backup(walks, walksKey)).toBe(200);
  expect(await backup(songs, walksKey)).toBe(404);

  const unavailable = walks.cloudWith(async (input, init) => {
    const request = new Request(input, init);
    if (request.url.endsWith("/deploy/staff/remove")) return new Response(null, { status: 503 });
    return account.fetch(request);
  });
  expect(await unavailable.removePeople(project, ann)).toMatchObject({ status: "later" });
  expect(await backup(walks, walksKey)).toBe(404);
  expect(await backup(songs, songsKey)).toBe(200);
  expect(await cloud.removePeople(project, ann)).toMatchObject({
    status: "done",
    removed: ["ann@acme.example"],
    hasOwner: false,
  });
  expect(await backup(songs, songsKey)).toBe(200);
});
