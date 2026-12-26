import { openEngine, type Wish } from "@repo/cloud-projects";
import { bindingsOver } from "@repo/cloud-projects/testing/bindings";

import { account, findInstallation, token } from "./account.ts";
import { openFront } from "./front.ts";
import { foundBy } from "./scenarios/scenario.ts";

/** Deletes what a proof left behind that stopped halfway. The stack of `cloud/infra` stays. */
const front = await openFront("clean", []);
const cloud = openEngine({
  installation: await findInstallation(),
  account,
  token,
  ...bindingsOver(front.passOn),
  runtime: () => Promise.reject(new Error("Nobody needs one here.")),
  fetch: front.passOn,
});
const { unknown } = foundBy(await cloud.reconcile([]));
/** Only these have the name of their project. */
const isScript = /^(?:site|placeholder|runtime|site candidate)$/u;
const names = new Map(
  unknown.flatMap(({ kind, name, owner }) =>
    owner !== null && isScript.test(kind) ? [[owner, name]] : [],
  ),
);
for (const { owner } of unknown) if (owner !== null && !names.has(owner)) names.set(owner, "none");
await Promise.all(
  [...names].map(async ([id, name]) => {
    const want = (wanted: Wish) =>
      cloud.converge(
        { id, name },
        { wanted: async () => ({ ...wanted, known: Number.MAX_SAFE_INTEGER }) },
      );
    await want({ state: "offline", goesAt: 1 });
    console.log(name, await want({ state: "deleted", goesAt: 1 }));
  }),
);
console.log("Left:", foundBy(await cloud.reconcile([])).unknown);
await front.close();
