import { createHash, hash, randomUUID } from "node:crypto";
import type { DatabaseSync } from "node:sqlite";

import { acceptedFormats, hasStaffScope, type SiteDefinition } from "@repo/definition";
import { FirstOwner, StudioOwnership } from "@repo/definition/deployment-api";
import {
  accessRevision,
  activatePath,
  addedModulesFile,
  blockRevision,
  createRewinding,
  type DeployerPurpose,
  deployerFileOf,
  readMigrationsSql,
  restoredTable,
  restoringTable,
  rewindingTable,
  versionHeaderName,
} from "@repo/definition/hosting";
import { SiteDefinitionSchema } from "@repo/definition/schema";
import { timeOfCopy } from "@repo/module/host";
import * as Schema from "effect/Schema";

import { bindingOf, codeOf, type FakeVersion, textOf } from "./account.ts";
import { bookmarkOf } from "./object-export.ts";

export interface FakeDatabase {
  readonly name: string;
  /** What a command writes through Cloudflare's API. */
  readonly sql: DatabaseSync;
  /**
   * Its earlier states, oldest first. The place in this list is the bookmark. Cloudflare keeps the
   * object's own values with the database, so the row of the live Runtime is part of a state.
   */
  readonly past: {
    readonly at: number;
    readonly content: Uint8Array;
    readonly liveRuntime: string | null;
    readonly key: string;
  }[];
  /** The newest moment that somebody asked for, while Cloudflare's own copy doesn't have it yet. */
  notExportedYet?: number | null;
  readonly releases: SiteDefinition[];
  live: number | null;
  /** The row of the site's object that names the version of the Runtime for visitors. */
  liveRuntime: string | null;
  /** What the site signs with. */
  key: string;
  /** The version of the Runtime that connected the site's payment providers last. */
  activatedBy?: string;
  /** The addresses of its owners. A test sets them. */
  owners?: readonly string[];
  ownership?: number;
  nomination?: { id: string; email: string; expiresAt: number };
  /** What `disconnect` answers. */
  webhooks?: readonly { provider: string; account: string; url: string }[];
  /** Whether the site's work for later waits, as it does for a project that is offline. */
  isResting: boolean;
  /** The Runtime that made its tables last. */
  preparedBy: string | null;
  /** The version of the Runtime that each release has. */
  readonly versionsOf: Map<number, string>;
}

/** Keeps the state of now under a time, as Cloudflare does for 30 days, and gives its place. */
export const noteState = (database: FakeDatabase, at = Infinity) =>
  database.past.push({
    at,
    content: database.sql.serialize(),
    liveRuntime: database.liveRuntime,
    key: database.key,
  }) - 1;

/** Backup rules for the tables that `fillShop` creates in `shop-data.ts`. */
const shopRules = {
  without: ["sessions"],
  files: ["SELECT key, bytes FROM photos"],
  afterwards: [`DELETE FROM work WHERE due_at <= ${timeOfCopy}`],
  withoutKey: [
    "UPDATE people SET second_step = 0",
    "UPDATE pakshi_backups SET source = lower(hex(randomblob(16)))",
  ],
};

/** What the tests upload as one version of the Runtime. */
export function runtimeCode(note: string) {
  const enforcesStaffScope = note.startsWith("capable");
  const code = Buffer.from(
    `export const enforcesStaffScope = ${enforcesStaffScope}; export const shell = () => ({}); export class Runtime { fetch() {} } // ${note}`,
  );
  return { code, enforcesStaffScope };
}
export const isRuntime = (version: FakeVersion) => codeOf(version).includes("class Runtime");

/** The versions of the Runtime that a script has, in the order of its entry. */
type Script = Pick<FakeVersion, "modules">;
const runtimesIn = ({ modules }: Script) =>
  modules.flatMap(({ name }) => /^runtime-(.+)\/worker\.js$/u.exec(name)?.[1] ?? []);

/** The version that visitors get: the one that the object's row names, or the first. */
export const liveRuntimeOf = (version: Script, { liveRuntime }: FakeDatabase) => {
  const all = runtimesIn(version);
  return liveRuntime !== null && all.includes(liveRuntime) ? liveRuntime : (all[0] ?? "");
};
/** The file with the modules that the site added, beside that version. */
export function liveModulesOf(script: Script, database: FakeDatabase) {
  const file = `runtime-${liveRuntimeOf(script, database)}/${addedModulesFile}`;
  const added = script.modules.find(({ name }) => name === file);
  return added ? textOf(added) : null;
}

/** The purposes of the keys that open each address, beside those for everything. */
const alsoFor = (method: string, pathname: string): readonly DeployerPurpose[] => {
  if (pathname === "/deploy/backup") return ["backup", "restore"];
  if (pathname === "/deploy/backup/erased") return ["backup", "erasures"];
  if (pathname === "/deploy/files/known") return ["restore"];
  if (pathname === "/deploy/file") return [method === "GET" ? "backup" : "restore"];
  if (pathname === "/deploy/database") return ["restore"];
  const forBackup = ["/backup/files", "/database/now"];
  if (forBackup.some((path) => pathname === `/deploy${path}`)) return ["backup"];
  return [];
};

const hasTable = ({ sql }: FakeDatabase, name: string) =>
  sql.prepare("SELECT 1 FROM sqlite_schema WHERE name = ?").get(name) !== undefined;

const hasRestoredReleases = (database: FakeDatabase) =>
  hasTable(database, restoredTable) && hasTable(database, "pakshi_releases");

/** A private restore can report the release that was live on the source. */
function restoredRelease(database: FakeDatabase) {
  if (!hasRestoredReleases(database)) return null;
  return (
    database.sql
      .prepare(
        "SELECT number FROM pakshi_releases WHERE live_at IS NOT NULL ORDER BY live_at DESC, number DESC LIMIT 1",
      )
      .get()?.["number"] ?? null
  );
}

/** What the Runtime says to a backup about records that aren't whole. */
function unfinishedIn(database: FakeDatabase) {
  if (hasTable(database, restoringTable)) return "restore";
  if (!hasTable(database, rewindingTable)) return null;
  return database.sql.prepare(`SELECT 1 FROM ${rewindingTable}`).get() ? "rewind" : null;
}

async function isAllowed(request: Request, hasFile: (file: string) => boolean) {
  const key = request.headers.get("authorization")?.replace("Bearer ", "") ?? "";
  const purposes = alsoFor(request.method, new URL(request.url).pathname);
  // The tests have clocks of their own, so no key is too old here.
  const file = await deployerFileOf(key, ["everything", ...purposes], 0);
  return file !== null && hasFile(file);
}

const Batch = Schema.Struct({
  batch: Schema.Array(
    Schema.Struct({
      sql: Schema.String,
      params: Schema.optionalKey(
        Schema.Array(Schema.NullOr(Schema.Union([Schema.String, Schema.Finite]))),
      ),
    }),
  ),
});

const GoTo = Schema.Struct({
  bookmark: Schema.String,
  wayBack: Schema.NullOr(Schema.Struct({ bookmark: Schema.String, at: Schema.Int })),
});

/** The object runs a batch as one transaction. */
function runBatch({ sql }: FakeDatabase, { batch }: typeof Batch.Type) {
  sql.exec("BEGIN");
  try {
    const rows = batch.map(({ sql: text, params = [] }) => {
      const statement = sql.prepare(text);
      statement.setReturnArrays(true);
      return statement.all(...params);
    });
    sql.exec("COMMIT");
    return Response.json(rows);
  } catch (error) {
    sql.exec("ROLLBACK");
    return new Response(String(error), { status: 500 });
  }
}

/** The object gives a release its own version when somebody makes it live, if the script has that one. */
async function versionToActivate(request: Request, script: Script, { versionsOf }: FakeDatabase) {
  if (new URL(request.url).pathname !== activatePath) return null;
  const { release } = await Schema.decodeUnknownPromise(Schema.Struct({ release: Schema.Int }))(
    await request.clone().json(),
  );
  const its = versionsOf.get(release);
  return its !== undefined && runtimesIn(script).includes(its) ? its : null;
}

/** The deployment API of the Runtime Worker, with one rule of a payments module. */
export async function fakeRuntime(
  version: FakeVersion,
  database: FakeDatabase | undefined,
  request: Request,
  files: Map<string, Uint8Array>,
  {
    entrance = version,
    hasKey = (file) => files.has(`${bindingOf(version, "FILES")?.bucket_name ?? ""}/${file}`),
  }: {
    /** The version of the Worker in front of the object, which can still be the one from before. */
    readonly entrance?: FakeVersion;
    /** Where the files for keys are, if not in the site's own bucket. */
    readonly hasKey?: (file: string) => boolean;
  } = {},
) {
  if (!database) return new Response("The database is gone.", { status: 500 });
  // A Worker that throws answers nobody, whichever version of the Runtime they name.
  if (codeOf(entrance).includes("broken shell"))
    return new Response("<html>Worker threw exception</html>", { status: 500 });
  // Only a deployment names a version, and it is the shell that looks for it.
  const own =
    request.headers.get(versionHeaderName) ??
    (await versionToActivate(request, version, database)) ??
    liveRuntimeOf(version, database);
  if (!runtimesIn(version).includes(own))
    return new Response("This Runtime has no such version.", { status: 404 });
  if (!(await isAllowed(request, hasKey))) return new Response("Not found", { status: 404 });
  const refuse = (refused: string) => Response.json({ refused }, { status: 422 });
  if (request.headers.get("authorization")?.startsWith("Bearer restore.") && database.live !== null)
    return refuse("No restore into this site is under way.");
  const { pathname, searchParams } = new URL(request.url);
  const bucket = bindingOf(version, "FILES")?.bucket_name ?? "";
  const receipt = (key: string, content: Uint8Array) => ({
    key,
    bytes: content.byteLength,
    sha256: hash("sha256", content),
  });
  switch (pathname) {
    case "/deploy/backup": {
      const supported = { migrations: { shop: 1, backups: 1 }, without: shopRules.without };
      const installed = hasTable(database, "pakshi_migrations");
      return Response.json({
        version: own,
        migrations: installed
          ? Object.fromEntries(
              database.sql
                .prepare(readMigrationsSql)
                .all()
                .map(({ module, number }) => [module, number]),
            )
          : {},
        rules: !installed
          ? { without: [], files: [], afterwards: [], withoutKey: [] }
          : hasTable(database, "staff_scope_reviews")
            ? { ...shopRules, without: [...shopRules.without, "staff_scope_reviews"] }
            : shopRules,
        supported,
      });
    }
    case "/deploy/backup/files":
      return Response.json(
        hasTable(database, "photos")
          ? shopRules.files.flatMap((sql) => database.sql.prepare(sql).all())
          : [],
      );
    case "/deploy/backup/erased": {
      const restore = searchParams.get("restore") === "true";
      const readEntry = Schema.decodeUnknownSync(Schema.Struct({ entry: Schema.String }));
      const entries = (sql: string) =>
        database.sql
          .prepare(sql)
          .iterate()
          .map((row) => readEntry(row));
      return Response.json({
        source: hasTable(database, "pakshi_backups")
          ? (database.sql.prepare("SELECT source FROM pakshi_backups").get()?.["source"] ?? null)
          : null,
        staffRevision: null,
        accessRevision:
          restore && hasTable(database, "access_grants")
            ? accessRevision(entries, createHash("sha256"))
            : null,
        ...(restore &&
          hasTable(database, "accounts") && {
            blockRevision: blockRevision(entries, createHash("sha256")),
          }),
        accounts: [],
        files: [],
      });
    }
    case "/deploy/files/known": {
      const keys = await Schema.decodeUnknownPromise(Schema.Array(Schema.String))(
        await request.json(),
      );
      return Response.json(
        keys.flatMap((key) => {
          const content = files.get(`${bucket}/${key}`);
          return content ? [receipt(key, content)] : [];
        }),
      );
    }
    case "/deploy/file": {
      const key = searchParams.get("key") ?? "";
      const file = `${bucket}/${key}`;
      const stored = files.get(file);
      if (request.method === "GET")
        return stored ? new Response(Buffer.from(stored)) : new Response(null, { status: 410 });
      if (stored) return Response.json(receipt(key, stored));
      const content = new Uint8Array(await request.arrayBuffer());
      const saved = receipt(key, content);
      if (saved.sha256 !== searchParams.get("sha256")) return refuse("The checksum did not match.");
      files.set(file, content);
      return Response.json(saved);
    }
    case "/deploy/status": {
      const live = database.live && database.releases[database.live - 1];
      const capable = runtimesIn(version).filter((name) =>
        version.modules.some(
          (file) =>
            file.name === `runtime-${name}/worker.js` &&
            textOf(file).includes("enforcesStaffScope = true"),
        ),
      );
      return Response.json({
        staffScope: {
          required: !!live && hasStaffScope(live),
          capable,
        },
        version: own,
        worker: version.id,
        accepts: acceptedFormats,
        live: database.live ?? restoredRelease(database),
        runtimes: { live: liveRuntimeOf(version, database), all: runtimesIn(version) },
        releases: [...database.versionsOf].map(([release, its]) => ({
          release,
          version: runtimesIn(version).includes(its) ? its : null,
        })),
      });
    }
    case "/deploy/problems":
      return Response.json({ problems: [] });
    case "/deploy/runtime": {
      const { to } = await Schema.decodeUnknownPromise(Schema.Struct({ to: Schema.String }))(
        await request.json(),
      );
      if (!runtimesIn(version).includes(to)) return refuse(`There is no version ${to}.`);
      database.liveRuntime = to;
      return Response.json({ live: to });
    }
    case "/deploy/database":
      return runBatch(database, await Schema.decodeUnknownPromise(Batch)(await request.json()));
    case "/deploy/database/now": {
      const index = noteState(database);
      database.notExportedYet = index;
      return Response.json({
        bookmark: bookmarkOf(index),
        at: Date.now(),
        unfinished: unfinishedIn(database),
        key: `the name of ${database.key}`,
      });
    }
    case "/deploy/database/moment": {
      const found = database.past.findLastIndex(({ at }) => at <= Number(searchParams.get("at")));
      return found < 0
        ? new Response("The database has no history of that time.", { status: 410 })
        : Response.json({ bookmark: bookmarkOf(found) });
    }
    case "/deploy/database/go": {
      const { bookmark, wayBack } = await Schema.decodeUnknownPromise(GoTo)(await request.json());
      const state = database.past[Number(bookmark)];
      if (!state) return new Response("There is no such moment.", { status: 500 });
      database.sql.deserialize(state.content);
      database.liveRuntime = state.liveRuntime;
      database.key = state.key;
      // As the object does with its note, before it answers anybody again.
      if (wayBack) {
        database.sql.exec(`DROP TABLE IF EXISTS ${rewindingTable}`);
        database.sql.exec(createRewinding);
        database.sql
          .prepare(`INSERT INTO ${rewindingTable} VALUES (?, ?)`)
          .run(wayBack.bookmark, wayBack.at);
      }
      return new Response(null, { status: 204 });
    }
    case "/deploy/rest":
      database.isResting = true;
      return new Response(null, { status: 204 });
    case "/deploy/left-behind": {
      const next = await Schema.decodeUnknownPromise(SiteDefinitionSchema)(await request.json());
      const live = database.live ? database.releases[database.live - 1] : undefined;
      const values = Object.keys(live?.collections ?? {})
        .filter((name) => !(name in next.collections))
        .map((place) => ({ place, entries: 1, isInside: false }));
      return Response.json({ values, remarks: [], keptUntil: Date.UTC(2027, 0, 31) });
    }
    case "/deploy/prepare": {
      if (hasTable(database, restoringTable))
        return refuse(
          "A restore into this site hasn't finished, so not all of its data is there. Run `npx pakshi restore` again with the same folder, or delete this site and make another one.",
        );
      const definition = await Schema.decodeUnknownPromise(SiteDefinitionSchema)(
        await request.json(),
      );
      if (definition.payments?.currencies["GBP"] === "strype")
        return refuse(
          'payments.currencies names "strype", and Pakshi can\'t collect money with that.',
        );
      database.preparedBy = own;
      const release = hasRestoredReleases(database)
        ? Number(
            database.sql
              .prepare("INSERT INTO pakshi_releases (definition, prepared_at) VALUES (?, ?)")
              .run(JSON.stringify(definition), Date.now()).lastInsertRowid,
          )
        : database.releases.length + 1;
      database.releases[release - 1] = definition;
      database.versionsOf.set(release, own);
      return Response.json({ release });
    }
    case "/deploy/activate": {
      const { release } = await Schema.decodeUnknownPromise(Schema.Struct({ release: Schema.Int }))(
        await request.json(),
      );
      if (hasTable(database, rewindingTable))
        return refuse(
          "The records of this site are from an earlier time, and the rewind hasn't finished. Run the same `npx pakshi rewind` again, and it goes on.",
        );
      if (!database.releases[release - 1] && release !== restoredRelease(database))
        return refuse(`There is no release ${release}.`);
      if (hasRestoredReleases(database))
        database.sql
          .prepare("UPDATE pakshi_releases SET live_at = ? WHERE number = ?")
          .run(Date.now(), release);
      database.isResting = false;
      database.sql.exec(`DROP TABLE IF EXISTS ${restoredTable}`);
      database.live = release;
      database.liveRuntime = own;
      database.versionsOf.set(release, own);
      database.activatedBy = version.id;
      return Response.json({ live: release });
    }
    case "/deploy/disconnect":
      return Response.json({ webhooks: database.webhooks ?? [] });
    case "/deploy/key":
      database.key = randomUUID();
      return new Response(null, { status: 204 });
    case "/deploy/preview-studio": {
      if (bindingOf(version, "SIMULATED")?.text !== "preview")
        return Response.json({ refused: "This is not a preview." }, { status: 422 });
      return Response.json({
        url: new URL("/studio/invitation#" + randomUUID(), request.url).href,
      });
    }
    case "/deploy/studio-ownership": {
      const { studio, ownership } = Schema.decodeUnknownSync(StudioOwnership)(await request.json());
      if (
        !bindingOf(version, "DEPLOYERS") ||
        bindingOf(version, "SIMULATED") ||
        bindingOf(version, "STUDIO_ADDRESS")?.text !== studio
      )
        return refuse("Wrong Studio ownership.");
      if (database.preparedBy === null) return new Response(null, { status: 204 });
      if (ownership < (database.ownership ?? 0)) return refuse("Wrong Studio ownership.");
      if (ownership > (database.ownership ?? 0)) delete database.nomination;
      database.ownership = ownership;
      return new Response(null, { status: 204 });
    }
    case "/deploy/first-owner": {
      const { email, replace, hosted } = Schema.decodeUnknownSync(FirstOwner)(await request.json());
      if (
        bindingOf(version, "SIMULATED") ||
        Boolean(bindingOf(version, "DEPLOYERS")) !== Boolean(hosted) ||
        (hosted &&
          (bindingOf(version, "STUDIO_ADDRESS")?.text !== hosted.studio ||
            hosted.ownership !== (database.ownership ?? 0)))
      )
        return refuse("Wrong Studio ownership.");
      if (database.owners !== undefined) return Response.json({ status: "initialized" });
      const before = database.nomination;
      if (before && before.expiresAt > Date.now() && replace === null)
        return Response.json({ status: "pending", id: before.id, expiresAt: before.expiresAt });
      if (replace !== null && (before?.id !== replace || before.expiresAt <= Date.now()))
        return refuse("That invitation is no longer pending.");
      const mail = database.live && database.releases[database.live - 1]?.email;
      if (hosted && !mail) return refuse("This site needs email.");
      const id = randomUUID();
      const expiresAt = Date.now() + 7 * 86_400_000;
      database.nomination = { email, id, expiresAt };
      if (mail) return Response.json({ status: "queued", id, expiresAt });
      const url = new URL("/studio/invitation#" + randomUUID(), request.url).href;
      return Response.json({ status: "handoff", id, url, expiresAt });
    }
    case "/deploy/staff/remove": {
      const { emails } = await Schema.decodeUnknownPromise(
        Schema.Struct({ emails: Schema.Array(Schema.String) }),
      )(await request.json());
      if (database.nomination && emails.includes(database.nomination.email))
        delete database.nomination;
      const staff = database.owners ?? [];
      if (database.owners) database.owners = staff.filter((email) => !emails.includes(email));
      return Response.json({
        removed: staff.filter((email) => emails.includes(email)),
        hasOwner: (database.owners?.length ?? 0) > 0,
        staying: [],
      });
    }
    case "/deploy/sign-in": {
      const url = new URL("/pakshi/sign-in#only-once", request.url).href;
      return Response.json({ url, expiresAt: Date.now() + 3_600_000 });
    }
    default:
      return new Response("Not found", { status: 404 });
  }
}
