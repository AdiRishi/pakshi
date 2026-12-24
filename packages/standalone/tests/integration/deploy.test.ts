import assert from "node:assert/strict";
import { mkdirSync, readFileSync, statSync } from "node:fs";

import {
  calendar,
  forms,
  interrupted,
  media,
  members,
  onEachHost,
  records,
  seal,
  seats,
  writeSeats,
} from "./host.ts";

const walks = { publishing: true, fields: { title: { type: "text", localized: true } } };
const content = calendar({ walks });

await onEachHost(
  "a deployment can add a form, a language, a first collection and modules, and remove them again",
  async (context, account) => {
    const { publish, page, call, operate } = await account(context);
    await publish(seal("calendar", { modules: [forms(), content] }));
    const next = seal("map", {
      modules: [
        calendar({ walks }, ["en", "fr"]),
        media,
        forms({ more: ["party"] }),
        records({ bookings: { fields: { guest: { type: "text" } } } }),
        seats(12),
      ],
    });
    writeSeats();
    const release = await publish(next);
    assert.equal(release.deployment, 2);
    assert.equal(await page(), "map");
    assert.ok((await page("/api/ready")).startsWith(next.id + ":walks-runtime:"));
    assert.partialDeepStrictEqual(await (await operate("content/config")).json(), {
      locales: ["en", "fr"],
    });
    assert.equal((await operate("forms/retention", { form: "party" })).status, 200);
    assert.equal((await operate("media/list", {})).status, 200);
    assert.equal(await call("seats/free"), 12);
    const added = await operate("data/bookings.create", {
      key: "first",
      values: { guest: "Ada" },
    });
    assert.partialDeepStrictEqual(await added.json(), { status: "saved" });
    await publish(seal("calendar", { modules: [forms(), content] }));
    assert.equal(await page(), "calendar");
    assert.equal((await operate("seats/total")).status, 404);
    assert.equal((await operate("media/list", {})).status, 404);
  },
);

await onEachHost(
  "removing a module closes its staff API and keeps its settings for a later release",
  async (context, account) => {
    const { publish, operate } = await account(context);
    const build = seal("calendar", { modules: [forms(), content] });
    await publish(build);
    const changed = await operate("forms/setRetention", { form: "walk", days: 30, previous: null });
    assert.ok(changed.ok, await changed.text());
    await publish(seal("news", { modules: [content] }));
    assert.equal((await operate("forms/retention", { form: "walk" })).status, 404);
    await publish(build);
    assert.deepEqual(await (await operate("forms/retention", { form: "walk" })).json(), {
      days: 30,
    });
  },
);

await onEachHost(
  "a page from the previous release can still load its hashed scripts",
  async (context, account) => {
    const { publish, page } = await account(context);
    await publish(seal("calendar", { modules: [forms()] }));
    await publish(seal("map", { modules: [forms()] }));
    assert.equal(await page("/assets/calendar-Xb6x2vDt.js"), 'console.log("calendar")');
    assert.equal(await page("/assets/map-Xb6x2vDt.js"), 'console.log("map")');
  },
);

await onEachHost(
  "another checkout deploys with only the account's credentials",
  async (context, account) => {
    const { publish, page, staffApi } = await account(context);
    const build = seal("members", members);
    const settings = { PAKSHI_EMAIL_FROM: "walks@example.com" };
    await assert.rejects(publish(build, {}), /PAKSHI_EMAIL_FROM/u);
    const first = await publish(build, settings);
    mkdirSync("second-checkout");
    process.chdir("second-checkout");
    const second = await publish(seal("directory", members), {});
    assert.equal(await page(), "directory");
    assert.equal(second.databaseId, first.databaseId);
    assert.notEqual(second.headerFile, first.headerFile);
    assert.equal(readFileSync(second.headerFile, "utf8"), readFileSync(first.headerFile, "utf8"));
    assert.equal(statSync(second.headerFile).mode & 0o777, 0o600);
    assert.equal((await staffApi("/modules")).status, 200);
  },
);

await onEachHost(
  "an unsafe collection change stops before visitors or staff see any of the release",
  async (context, account) => {
    const { publish, page, staffApi, operate } = await account(context);
    const live = seal("calendar", { modules: [content] });
    await publish(live);
    const unsafe = calendar({ walks: { publishing: true, fields: { title: { type: "number" } } } });
    const seen = async () => ({
      page: await page(),
      content: await (await operate("content/config")).json(),
      modules: await (await staffApi("/modules")).json(),
    });
    const before = await seen();
    await assert.rejects(publish(seal("broken", { modules: [unsafe] })), /walks\.title/u);
    assert.deepEqual(await seen(), before);
    await assert.rejects(publish(seal("broken", { modules: [forms(), unsafe] })), /walks\.title/u);
    assert.deepEqual(await seen(), before);
    const fixed = await publish(seal("map", { modules: [forms(), content] }));
    assert.equal(fixed.buildId, seal("map", { modules: [forms(), content] }).id);
    assert.equal(await page(), "map");
  },
);

await onEachHost(
  "repeating the command finishes a deployment that lost its connection",
  async (context, account) => {
    const { publish, page, operate, open } = await account(context);
    const settings = "simulated" as const;
    const first = seal("calendar", { modules: [content] });
    await assert.rejects(
      publish(first, settings, interrupted(open, "before the switch")),
      /Connection lost/u,
    );
    await publish(first);
    const next = seal("map", { modules: [forms(), content] });
    await assert.rejects(
      publish(next, settings, interrupted(open, "before the switch")),
      /Connection lost/u,
    );
    assert.equal(await page(), "calendar");
    assert.equal((await operate("content/config")).status, 200);
    await assert.rejects(
      publish(next, settings, interrupted(open, "after the switch")),
      /Connection lost/u,
    );
    await publish(next);
    assert.equal(await page(), "map");
    assert.equal((await operate("content/config")).status, 200);
  },
);

await onEachHost("a different build can follow an interrupted one", async (context, account) => {
  const { publish, page, operate, open } = await account(context);
  await publish(seal("calendar", { modules: [content] }));
  await assert.rejects(
    publish(
      seal("map", { modules: [forms(), content] }),
      "simulated",
      interrupted(open, "after the switch"),
    ),
    /Connection lost/u,
  );
  await publish(seal("list", { modules: [content] }));
  assert.equal(await page(), "list");
  assert.equal(await page("/assets/map-Xb6x2vDt.js"), 'console.log("map")');
  assert.equal((await operate("content/config")).status, 200);
});

await onEachHost("simultaneous deployments take turns", async (context, account) => {
  const { publish, page } = await account(context);
  await publish(seal("calendar", { modules: [forms()] }));
  const releases = await Promise.all([
    publish(seal("map", { modules: [forms()] })),
    publish(seal("list", { modules: [forms()] })),
  ]);
  const [earlier, later] = releases.toSorted((a, b) => a.deployment - b.deployment);
  assert.deepEqual([earlier?.deployment, later?.deployment], [2, 3]);
  assert.ok((await page("/api/ready")).startsWith(later?.buildId + ":walks-runtime:"));
});
