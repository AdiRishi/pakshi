import type { DatabaseSync } from "node:sqlite";

import { acceptedFormats, type SiteDefinition } from "@repo/definition";
import {
  createDeployers,
  type DeployerPurpose,
  findDeployer,
  hashDeployerKey,
  isSignedKeyFor,
  restoringTable,
  versionHeaderName,
} from "@repo/definition/hosting";
import { SiteDefinitionSchema } from "@repo/definition/schema";
import * as Schema from "effect/Schema";

import { bindingOf, codeOf, type FakeVersion } from "./account.ts";

export interface FakeDatabase {
  readonly name: string;
  /** What a command writes through Cloudflare's API. */
  readonly sql: DatabaseSync;
  /** Its earlier states, oldest first. */
  readonly past: { readonly at: number; readonly content: Uint8Array }[];
  readonly releases: SiteDefinition[];
  live: number | null;
  /** The version of the Runtime that connected the site's payment providers last. */
  activatedBy?: string;
  /** What `disconnect` answers. */
  webhooks?: readonly { provider: string; account: string; url: string }[];
  /** The Runtime that made its tables last. */
  preparedBy: string | null;
}

/** What a module would say about the tables in `packages/deploy/tests/shop-data.ts`. */
const shopRules = {
  without: ["sessions", "pakshi_deployers"],
  files: ["SELECT key, bytes FROM photos"],
  afterwards: ["DELETE FROM work WHERE due_at <= $moment"],
  withoutKey: ["UPDATE people SET second_step = 0"],
};

/** What the tests upload as the Runtime. */
export const runtimeCode = (note: string) =>
  Buffer.from(`export default class Runtime { fetch() {} queue() {} } // ${note}`);
export const isRuntime = (version: FakeVersion) => codeOf(version).includes("class Runtime");

/** The purposes of the keys that open each address, beside those for everything. */
const alsoFor = (method: string, pathname: string): readonly DeployerPurpose[] => {
  if (pathname === "/deploy/backup") return ["backup", "restore"];
  if (pathname === "/deploy/files/known") return ["restore"];
  if (pathname === "/deploy/file") return [method === "GET" ? "backup" : "restore"];
  return [];
};

const hasTable = ({ sql }: FakeDatabase, name: string) =>
  sql.prepare("SELECT 1 FROM sqlite_schema WHERE name = ?").get(name) !== undefined;

async function isAllowed(version: FakeVersion, database: FakeDatabase, request: Request) {
  if (request.headers.get(versionHeaderName) !== version.id) return false;
  const key = request.headers.get("authorization")?.replace("Bearer ", "") ?? "";
  // Only Pakshi Cloud binds a candidate.
  if (bindingOf(version, "CANDIDATE"))
    return isSignedKeyFor(
      key,
      ["everything", ...alsoFor(request.method, new URL(request.url).pathname)],
      { secret: bindingOf(version, "PAKSHI_KEY")?.text ?? "", now: 0 },
    );
  return (
    hasTable(database, "pakshi_deployers") &&
    database.sql.prepare(findDeployer).get(await hashDeployerKey(key)) !== undefined
  );
}

/** The deployment API of the Runtime Worker, with one rule of a payments module. */
export async function fakeRuntime(
  version: FakeVersion,
  database: FakeDatabase | undefined,
  request: Request,
  files: Map<string, Uint8Array>,
) {
  if (!database) return new Response("The database is gone.", { status: 500 });
  if (!(await isAllowed(version, database, request)))
    return new Response("Not found", { status: 404 });
  const own = bindingOf(version, "PAKSHI_VERSION")?.text ?? null;
  const refuse = (refused: string) => Response.json({ refused }, { status: 422 });
  const { pathname, searchParams } = new URL(request.url);
  const bucket = bindingOf(version, "FILES")?.bucket_name ?? "";
  const file = `${bucket}/${searchParams.get("key")}`;
  switch (pathname) {
    case "/deploy/backup":
      return Response.json({ version: own, migrations: { shop: 1 }, rules: shopRules });
    case "/deploy/files/known": {
      const keys = await Schema.decodeUnknownPromise(Schema.Array(Schema.String))(
        await request.json(),
      );
      return Response.json(keys.filter((key) => files.has(`${bucket}/${key}`)));
    }
    case "/deploy/file": {
      if (request.method === "GET")
        return files.has(file)
          ? new Response(Buffer.from(files.get(file) ?? []))
          : new Response(null, { status: 410 });
      files.set(file, new Uint8Array(await request.arrayBuffer()));
      return Response.json({ key: searchParams.get("key") });
    }
    case "/deploy/status":
      return Response.json({ version: own, accepts: acceptedFormats, live: database.live });
    case "/deploy/left-behind": {
      const next = await Schema.decodeUnknownPromise(SiteDefinitionSchema)(await request.json());
      const live = database.live ? database.releases[database.live - 1] : undefined;
      const values = Object.keys(live?.collections ?? {})
        .filter((name) => !(name in next.collections))
        .map((place) => ({ place, entries: 1, isInside: false }));
      return Response.json({ values, keptUntil: Date.UTC(2027, 0, 31) });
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
      database.sql.exec(createDeployers);
      database.preparedBy = own;
      return Response.json({ release: database.releases.push(definition) });
    }
    case "/deploy/activate": {
      const { release } = await Schema.decodeUnknownPromise(Schema.Struct({ release: Schema.Int }))(
        await request.json(),
      );
      if (release > database.releases.length) return refuse(`There is no release ${release}.`);
      database.live = release;
      database.activatedBy = version.id;
      return Response.json({ live: release });
    }
    case "/deploy/disconnect":
      return Response.json({ webhooks: database.webhooks ?? [] });
    case "/deploy/owner": {
      const url = new URL("/studio/new-password#only-once", request.url).href;
      return Response.json({ url, expiresAt: Date.now() + 86_400_000 });
    }
    case "/deploy/sign-in": {
      const url = new URL("/pakshi/sign-in#only-once", request.url).href;
      return Response.json({ url, expiresAt: Date.now() + 3_600_000 });
    }
    default:
      return new Response("Not found", { status: 404 });
  }
}
