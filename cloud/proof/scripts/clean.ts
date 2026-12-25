import { openCloud } from "@repo/cloud-projects";

import { account, findInstallation, token } from "./account.ts";

/** Deletes what a proof left behind that stopped halfway. The stack of `cloud/infra` stays. */
const cloud = openCloud({
  installation: await findInstallation(),
  account,
  token,
  masterSecret: "not needed to delete",
  uploadKeys: { id: "none", secret: "none" },
});
const { unknown } = await cloud.reconcile([]);
const names = new Map(
  unknown.flatMap(({ kind, name, owner }) =>
    owner !== null && /^(?:site|runtime|candidate|clock)$/u.test(kind) ? [[owner, name]] : [],
  ),
);
for (const { owner } of unknown) if (owner !== null && !names.has(owner)) names.set(owner, "none");
await Promise.all(
  [...names].map(async ([id, name]) =>
    console.log(
      name,
      await cloud.converge({ id, name }, { wanted: async () => ({ state: "deleted" }) }),
    ),
  ),
);
console.log("Left:", (await cloud.reconcile([])).unknown);
