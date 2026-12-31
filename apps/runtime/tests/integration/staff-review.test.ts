import { expect, it } from "vitest";

import { openAsOwner, openSite, siteOf, withApp } from "../support/studio.ts";
import { openDeployer } from "./deployer.ts";

it("lets the live owner approve losing site-wide access without deploying the prepared release", async () => {
  const branches = { made: "records", fields: { name: { kind: "text" } } } as const;
  const requests = {
    made: "records",
    fields: { branchId: { kind: "reference", to: "branches" } },
  } as const;
  const live = await openSite(siteOf({ collections: { branches, requests }, format: 5 }));
  const owner = await openAsOwner();
  const { id } = await owner.call("staff.me", {});
  const next = siteOf({
    collections: { branches, requests: { ...requests, staffScope: "branchId" } },
  });
  const deployer = await openDeployer();
  const prepared = await deployer.post("/deploy/prepare", JSON.stringify(next));
  const { release } = await prepared.json<{ release: number }>();
  const review = () => owner.call("staff.scope_review", { release });
  const shown = await review();
  expect(shown).toMatchObject({
    release,
    live,
    reviewRequired: true,
    approved: false,
    people: [
      {
        id,
        name: "Olga",
        collections: [
          {
            collection: "requests",
            before: [{ kind: "site", role: "owner", read: true }],
            after: [],
          },
        ],
      },
    ],
  });
  const admin = await withApp(owner);
  await admin.call("staff.approve_scope", { release, revision: shown.revision });
  expect((await review()).approved).toBe(true);
  expect(await (await deployer.get("/deploy/status")).json()).toMatchObject({ live });
});
