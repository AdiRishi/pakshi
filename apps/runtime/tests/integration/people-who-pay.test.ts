import type { Json } from "@repo/definition/wire";
import { expect, it } from "vitest";

import { rows } from "../support/database.ts";
import {
  askAsSite,
  handlersSeen,
  openAsOwner,
  openSite,
  settle,
  siteOf,
  studioAddress,
} from "../support/studio.ts";
import { openDeployer } from "./deployer.ts";

const stable = siteOf({
  accounts: { join: "anyone", signInWith: ["email"], fields: {} },
  payments: { currencies: { GBP: "stripe" } },
  handlers: {
    events: ["account.deleted", "subscription.ended"],
    jobs: [],
    actions: [],
    reports: [],
    workflows: [],
  },
  collections: {
    horses: {
      made: "records",
      owned: true,
      whenAccountDeleted: "delete",
      fields: { name: { kind: "text" } },
    },
  },
});

/** The site asks for a place in the stable, every month: for a visitor who is signed in, or by itself. */
async function startPlace(more: { readonly [key: string]: Json }, session?: string) {
  const sale = {
    title: "Stable",
    amount: { $money: [1000, "GBP"] },
    returnTo: "/thanks",
    cameFrom: "/",
    buyer: { name: null, email: null, place: null },
    taxCode: null,
    times: null,
    metadata: {},
    creates: null,
    opens: null,
    until: null,
    every: "month",
    first: null,
    for: null,
    once: null,
    ...more,
  };
  const answer = await askAsSite("payments.start", sale, null, session);
  return answer.json<{ ok?: { url: string }; refused?: { code: string } }>();
}

it("makes no bill that the owner of a record couldn't sign in to pay", async () => {
  await openSite(stable);
  const olga = await openAsOwner("Olga");
  const { id, version } = await olga.call("accounts.create", {
    person: { name: "Ines", phone: "+230 5123 4567" },
    invite: false,
  });
  await olga.call("records.create", {
    collection: "horses",
    id: "kestrel",
    values: { name: "Kestrel", accountId: id },
  });
  const forKestrel = { for: { horses: "kestrel" } };
  expect(await startPlace(forKestrel)).toMatchObject({ refused: { code: "cannot_pay" } });
  await olga.call("accounts.change", { id, version, values: { email: "ines@home.example" } });
  expect(await startPlace(forKestrel)).toMatchObject({ ok: {} });
});

it("ends a subscription once when its owner goes, together with the record that it made", async () => {
  await openSite(stable);
  const olga = await openAsOwner("Olga");
  const { id: accountId } = await olga.call("accounts.create", {
    person: { email: "ines@home.example" },
    invite: false,
  });
  const deployer = await openDeployer(studioAddress);
  const signedIn = await deployer.post(
    "/simulation/sign-in",
    JSON.stringify({ account: accountId }),
  );
  const session = await signedIn.json<string>();
  const { ok } = await startPlace({ creates: { horses: [{ name: "Kestrel" }] } }, session);
  await deployer.post("/simulation/pay", JSON.stringify({ url: ok?.url ?? "", outcome: "paid" }));
  await settle();
  const states = () => rows("SELECT state, ended_because FROM payments_subscriptions");
  expect(await states()).toEqual([{ state: "active", ended_because: null }]);

  await olga.call("accounts.delete", { id: accountId });
  await settle();
  expect(await states()).toEqual([{ state: "ended", ended_because: "removed" }]);
  expect((await handlersSeen()).toSorted()).toEqual([
    "event:account.deleted",
    "event:subscription.ended",
  ]);
  expect(await rows("SELECT id FROM records_horses WHERE deleted_at IS NULL")).toEqual([]);
});
