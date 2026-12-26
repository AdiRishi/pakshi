import { expect, it } from "vitest";

import { fakeCloud } from "./fake-cloud.ts";
import { buildOf, foundBy, openWalks } from "./project.ts";

it("closes the doors of whoever was removed, and leaves those of others open", async () => {
  const walks = await openWalks();
  const { cloud, project, account } = walks;
  await walks.deploy(buildOf("one"));
  const [theirs, colleagues] = [
    foundBy(await cloud.openDoor(project, "backup", "ann")),
    foundBy(await cloud.openDoor(project, "backup", "tom")),
  ];
  const statusOf = async ({ headers }: typeof theirs) =>
    (await walks.askRuntime("/deploy/backup", { headers })).status;
  expect([await statusOf(theirs), await statusOf(colleagues)]).toEqual([200, 200]);

  for (const database of account.databases.values())
    database.staff = ["ann@acme.example", "tom@acme.example"];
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
  const { cloud, project } = await openWalks(fakeCloud(), "new-id", "new");
  const ann = { accounts: ["ann"], emails: ["ann@acme.example"] };
  expect(await cloud.removePeople(project, ann)).toMatchObject({ status: "done", hasOwner: true });
});
