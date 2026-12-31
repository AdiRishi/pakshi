import { expect, it } from "vitest";

import { activateRelease, askAsSite, openAsOwner, openSite, siteOf } from "../support/studio.ts";
import { openDeployer } from "./deployer.ts";

const branches = { made: "records", fields: { name: { kind: "text" } } } as const;
const requests = {
  made: "records",
  fields: { branchId: { kind: "reference", to: "branches" } },
} as const;
const scoped = siteOf({
  collections: { branches, requests: { ...requests, staffScope: "branchId" } },
});

it("refuses to activate or serve a scoped candidate and keeps the previous release live", async () => {
  const current = await openSite(siteOf({ collections: { branches, requests }, format: 5 }));
  const deployer = await openDeployer();
  const prepared = await deployer.post("/deploy/prepare", JSON.stringify(scoped));
  expect(prepared.ok).toBe(true);
  const { release } = await prepared.json<{ release: number }>();
  await expect(activateRelease(release)).rejects.toThrow(/staffScope/u);
  const read = (number: number) =>
    askAsSite(
      "data.get",
      {
        collection: "requests",
        by: { id: "one" },
        language: null,
        include: [],
        withPrivate: false,
      },
      null,
      null,
      number,
    );
  expect(await (await read(release)).text()).toContain("staffScope");
  expect(await (await read(current)).json()).toEqual({ ok: null });
  expect(await (await deployer.get("/deploy/status")).json()).toMatchObject({ live: current });
});

it("reports records that need a destination before the release can be prepared", async () => {
  await openSite(
    siteOf({
      collections: {
        branches,
        requests: {
          ...requests,
          fields: { branchId: { ...requests.fields.branchId, optional: true } },
        },
      },
    }),
  );
  const owner = await openAsOwner();
  await owner.call("records.create", {
    collection: "branches",
    id: "syd",
    values: { name: "Sydney" },
  });
  await owner.call("records.create", {
    collection: "requests",
    id: "one",
    values: { branchId: "syd" },
  });
  await owner.call("records.create", {
    collection: "requests",
    id: "two",
    values: { branchId: null },
  });
  const deployer = await openDeployer();
  const preview = await deployer.post("/deploy/left-behind", JSON.stringify(scoped));
  expect(await preview.json()).toMatchObject({
    remarks: expect.arrayContaining([
      expect.stringMatching(/requests.branchId.*branches.*2 records.*1 .*live/u),
      expect.stringMatching(/1 staff member.*must review/u),
    ]),
  });
  const prepare = await deployer.post("/deploy/prepare", JSON.stringify(scoped));
  expect(prepare.status).toBe(422);
  expect(await prepare.text()).toMatch(/requests.branchId.*1 entry/u);
});
