import { openCloud } from "@repo/cloud-projects";

import { account, bucketKeys, findInstallation, token } from "./account.ts";
import { openFront } from "./front.ts";
import { foundBy } from "./scenarios/scenario.ts";

/** Deletes what a proof left behind that stopped halfway. The stack of `cloud/infra` stays. */
const front = await openFront("clean", []);
const cloud = openCloud({
  installation: await findInstallation(),
  account,
  token,
  masterSecret: "not needed to delete",
  bucketKeys: bucketKeys ?? { id: "none", secret: "none" },
  fetch: front.passOn,
});
const { unknown } = foundBy(await cloud.reconcile([]));
/** Only these have the name of their project. */
const isScript = /^(?:site|placeholder|runtime|site candidate|runtime candidate)$/u;
const names = new Map(
  unknown.flatMap(({ kind, name, owner }) =>
    owner !== null && isScript.test(kind) ? [[owner, name]] : [],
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
console.log("Left:", foundBy(await cloud.reconcile([])).unknown);
await front.close();
