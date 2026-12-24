import assert from "node:assert/strict";
import { test, type TestContext } from "node:test";
import { setTimeout as sleep } from "node:timers/promises";

import { addresses, attachHostname, deploy } from "@repo/standalone";

import { cloudflareAccount } from "./cloudflare.ts";
import { bundle, expireLease, instead, outcome, records, seal, target } from "./host.ts";

const config = { modules: [records({ bookings: { fields: { guest: { type: "text" } } } })] };
const publish = (name: string) =>
  deploy({ ...bundle, mode: "simulated", settings: {}, build: seal(name, config) });
const ready = async () => (await fetch("https://walks.team.workers.dev/api/ready")).text();
const api = `/client/v4/accounts/${target.accountId}`;
const timeout = 60_000;

type Account = ReturnType<typeof cloudflareAccount>;

function expire(account: Account) {
  for (const { name, db } of account.databases.values())
    if (name === "walks-deploy") db.exec(expireLease);
}

/** Alchemy renews a lease every 20 seconds. The returned function does it now, for every deployment. */
function renewals(context: TestContext) {
  const { setTimeout: wait, clearTimeout: stop, fetch: send } = globalThis;
  const due = new Map<unknown, () => void>();
  let renewed = 0;
  context.mock.method(globalThis, "setTimeout", (run: () => void, delay?: number) => {
    const timer = wait(run, delay);
    if (delay === 20_000) due.set(timer, run);
    return timer;
  });
  context.mock.method(globalThis, "clearTimeout", (timer: Parameters<typeof stop>[0]) => {
    due.delete(timer);
    stop(timer);
  });
  context.mock.method(globalThis, "fetch", (async (input, init) => {
    const answer = await send(input, init);
    const { pathname } = new URL(input instanceof Request ? input.url : input);
    if (init && pathname.endsWith("/query")) {
      const statement = await new Request("https://d1.example", init).text();
      if (/"UPDATE alchemy .*__lease__/u.test(statement)) renewed++;
    }
    return answer;
  }) satisfies typeof fetch);
  return async () => {
    assert.ok(due.size, "No deployment was waiting to renew its lease.");
    const expected = renewed + due.size;
    for (const run of due.values()) run();
    due.clear();
    while (renewed < expected) await sleep(5);
  };
}

type Moment = "before" | "during" | "after";

interface Sleep {
  /** The request that has just been answered when "alpha" falls asleep. */
  readonly after?: string;
  /** How many earlier requests to the same path to let through. */
  readonly skipped?: number;
  readonly renewed?: Moment;
  readonly clock?: "stopped";
  /** Whether nobody has deployed the site before. */
  readonly first?: true;
  /** What happens between the end of "bravo" and the moment that "alpha" wakes up. */
  readonly meanwhile?: () => Promise<void>;
}

/** Deploys "alpha", which sleeps past its lease while "bravo" is deployed. */
async function overtake(
  context: TestContext,
  { after = "/schema/prepare", skipped, renewed, clock, first, meanwhile }: Sleep = {},
) {
  const account = cloudflareAccount(context);
  if (!first) await publish("calendar");
  const renew = renewals(context);
  const at = async (moment: Moment) => {
    if (moment === renewed) await renew();
  };
  let version: string | undefined;
  const bravo = instead(
    context,
    after,
    async (send) => {
      const answer = await send();
      await at("before");
      expire(account);
      const during = instead(context, "/schema/confirm", async (confirm) => {
        await at("during");
        return confirm();
      });
      version = (await publish("bravo")).runtimeVersion;
      await during();
      await at("after");
      await meanwhile?.();
      return answer;
    },
    skipped,
  );
  if (clock) context.mock.timers.enable({ apis: ["Date"], now: Date.now() });
  const alpha = await outcome(publish("alpha"));
  await bravo();
  assert.match(alpha, /took over this site while this one was paused/u);
  assert.ok(version);
  assert.equal(account.liveVersion("walks-runtime"), version);
  assert.ok((await ready()).startsWith(seal("bravo", config).id));
}

const changes = "changes nothing of the one that replaced it";
await test(`a deployment that slept too long ${changes}`, { timeout }, (context) =>
  overtake(context),
);
for (const renewed of ["before", "during", "after"] as const)
  await test(
    `a deployment that renewed its lease ${renewed} another one ${changes}`,
    { timeout },
    (context) => overtake(context, { renewed }),
  );
for (const after of ["/initialize", "/schema/prepare", "/schema/begin"])
  await test(`a deployment whose clock stopped at ${after} ${changes}`, { timeout }, (context) =>
    overtake(context, { after, clock: "stopped" }),
  );

await test(
  "a first deployment that slept does not put its placeholder over the live site",
  { timeout },
  (context) =>
    // The first request finds out whether the name is free, and the second whether to reserve it.
    overtake(context, { first: true, after: `${api}/workers/scripts/walks/settings`, skipped: 1 }),
);

await test(
  "a deployment that slept keeps a hostname that was attached in the meantime",
  { timeout },
  async (context) => {
    await overtake(context, {
      after: `${api}/workers/domains`,
      meanwhile: async () => {
        await attachHostname({ ...target, hostname: "walks.example" });
      },
    });
    assert.equal((await addresses(target)).main, "https://walks.example");
  },
);

await test(
  "a deployment that wakes up leaves the new Runtime of a running one alone",
  { timeout },
  async (context) => {
    const account = cloudflareAccount(context);
    await publish("calendar");
    const saved = `${api}/r2/buckets/walks-builds/objects/builds/${seal("alpha", config).id}`;
    let running: ReturnType<typeof publish> | undefined;
    const slept = instead(context, saved, async (send) => {
      const answer = await send();
      expire(account);
      const { promise: waiting, resolve: wake } = Promise.withResolvers<void>();
      // "bravo" waits here, with its Runtime uploaded, until "alpha" has ended.
      instead(context, "/schema/prepare", async (prepare) => {
        wake();
        await alpha;
        return prepare();
      });
      running = publish("bravo");
      await Promise.race([waiting, running]);
      return answer;
    });
    const alpha = outcome(publish("alpha"));
    assert.match(await alpha, /took over this site while this one was paused/u);
    await slept();
    const bravo = await running;
    assert.equal(account.liveVersion("walks-runtime"), bravo?.runtimeVersion);
    assert.ok((await ready()).startsWith(seal("bravo", config).id));
  },
);
