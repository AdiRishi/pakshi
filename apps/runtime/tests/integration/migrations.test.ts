import { siteObjectName } from "@repo/definition/hosting";
import { findRelease, releasesModule } from "@repo/kernel";
import { migrate } from "@repo/module/host";
import { Database, type Migrations } from "@repo/module/runtime";
import { runInDurableObject } from "cloudflare:test";
import { env } from "cloudflare:workers";
import * as Effect from "effect/Effect";
import { expect, it } from "vitest";

import { modules } from "../../src/modules.ts";
import { rows } from "../support/database.ts";
import { openSite, siteOf } from "../support/studio.ts";
import { backupInfo } from "./deployer.ts";

const table = /^\s*(?:CREATE (?:VIRTUAL )?TABLE|ALTER TABLE)\s+(\w+)/u;
const addsFreely =
  /^\s*(?:CREATE (?:(?:VIRTUAL )?TABLE|INDEX|TRIGGER|VIEW)|ALTER TABLE \w+ ADD|INSERT|UPDATE)\b/u;
/** They can refuse what an older Runtime writes, so they may only be there from the beginning. */
const restricts = /^\s*CREATE (?:UNIQUE INDEX|TRIGGER(?=[\s\S]*\bRAISE\b))\b[\s\S]*?\bON\s+(\w+)/u;

it("only adds to the tables that an older Runtime works with", () => {
  const harmful = modules.flatMap(({ id, migrations }) =>
    migrations.flatMap((statements, index) => {
      const made = statements.flatMap((statement) => table.exec(statement)?.[1] ?? []);
      return statements
        .filter((statement) => {
          const restricted = restricts.exec(statement)?.[1];
          return restricted === undefined
            ? !addsFreely.test(statement)
            : !made.includes(restricted);
        })
        .map((statement) => `${id} ${index + 1}: ${statement}`);
    }),
  );
  expect(harmful).toEqual([]);
});

const object = () => env.OBJECT.getByName(siteObjectName);
const run = <A, E>(work: Effect.Effect<A, E, Database>) =>
  runInDurableObject(object(), (_, { storage }) =>
    Effect.runPromise(Effect.provide(work, Database.layer(storage))),
  );

const addName = "ALTER TABLE pakshi_releases ADD COLUMN site_name TEXT";
const withNames: Migrations[number] = [
  addName,
  "UPDATE pakshi_releases SET site_name = definition ->> 'name'",
];
const installed = releasesModule.migrations.length;
const upgrade = (...batches: Migrations) =>
  run(
    migrate([{ ...releasesModule, migrations: [...releasesModule.migrations, ...batches] }], null),
  );

it("retries a failed framework upgrade after restart and lets the previous Runtime deploy a site", async () => {
  const original = siteOf({ name: "Pottery" });
  await openSite(original);
  await rows(`CREATE TRIGGER interrupt_backfill BEFORE UPDATE ON pakshi_releases
    BEGIN SELECT RAISE(ABORT, 'Backfill interrupted'); END`);
  await expect(upgrade(withNames)).rejects.toMatchObject({
    _tag: "MigrationFailed",
    message: expect.stringContaining("Backfill interrupted"),
  });

  await expect(
    runInDurableObject(object(), (_, state) => state.abort("Restart after failure")),
  ).rejects.toThrow("Restart after failure");
  expect((await backupInfo()).migrations).toMatchObject({ releases: installed });
  expect(
    await rows("SELECT name FROM pragma_table_info('pakshi_releases') WHERE name = 'site_name'"),
  ).toEqual([]);
  expect(await run(findRelease("live"))).toEqual({ number: 1, definition: original });

  await rows("DROP TRIGGER interrupt_backfill");
  await upgrade(withNames);
  expect((await backupInfo()).migrations).toMatchObject({ releases: installed + 1 });
  expect(await run(findRelease("live"))).toEqual({ number: 1, definition: original });

  const renamed = siteOf({ name: "Kiln" });
  await openSite(renamed);
  await upgrade(withNames);
  expect(await run(findRelease("live"))).toEqual({ number: 2, definition: renamed });
  expect(await run(findRelease(1))).toEqual({ number: 1, definition: original });
  expect(await rows("SELECT number, site_name FROM pakshi_releases ORDER BY number")).toEqual([
    { number: 1, site_name: "Pottery" },
    { number: 2, site_name: null },
  ]);
});

it("rejects an edited framework migration before applying later changes", async () => {
  await openSite(siteOf({ name: "Pottery" }));
  await upgrade(withNames);
  await expect(
    upgrade(
      [addName, "UPDATE pakshi_releases SET site_name = name"],
      ["UPDATE pakshi_releases SET site_name = upper(site_name)"],
    ),
  ).rejects.toMatchObject({
    _tag: "MigrationFailed",
    message: expect.stringContaining(`migration ${installed + 1} was changed`),
  });
  expect((await backupInfo()).migrations).toMatchObject({ releases: installed + 1 });
  expect(await rows("SELECT site_name FROM pakshi_releases")).toEqual([{ site_name: "Pottery" }]);
});
