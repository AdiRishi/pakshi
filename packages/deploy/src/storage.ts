import { setTimeout as sleep } from "node:timers/promises";

import { cloudflare, type CloudflareAuth, CloudflareError } from "@repo/publish-worker";
import * as Schema from "effect/Schema";

import type { Query } from "./store.ts";

const database = Schema.Struct({ uuid: Schema.NonEmptyString, name: Schema.NonEmptyString });
const readDatabase = Schema.decodeUnknownSync(database);
const readDatabases = Schema.decodeUnknownSync(Schema.Array(database));
const readResults = Schema.decodeUnknownSync(
  Schema.NonEmptyArray(Schema.Struct({ results: Schema.Array(Schema.Json) })),
);
const readObjects = Schema.decodeUnknownSync(
  Schema.NullOr(Schema.Array(Schema.Struct({ key: Schema.NonEmptyString }))),
);
const existingDatabase = 7502;

/** What Cloudflare calls the database and the bucket that hold a site's data. */
export const storageNames = (site: string) => ({
  database: site + "-data",
  files: site + "-files",
});

/** Queries D1 through Cloudflare's API, and keeps a site's deployment record there. */
export function siteDatabases(auth: CloudflareAuth, site: string) {
  const databaseName = site + "-deploy";
  /**
   * A busy database answers 429, and D1 answers a few requests with a passing server error,
   * sometimes after it did what they ask. So every request sent this way must be safe to repeat.
   */
  let deleted = false;
  async function database(path: string, init?: RequestInit) {
    for (const seconds of [1, 2, 4, 8, 16]) {
      try {
        return await cloudflare(auth, "/d1/database" + path, init);
      } catch (error) {
        // Alchemy still releases its lease in the deleted database, and ignores the failure.
        if (deleted || !(error instanceof CloudflareError)) throw error;
        if (error.status !== 429 && error.status < 500) throw error;
        console.error(`${error.message} Asking the database again in ${seconds} s.`);
        await sleep(seconds * 1000);
      }
    }
    return cloudflare(auth, "/d1/database" + path, init);
  }
  const query =
    (id: string): Query =>
    async (sql, ...params) => {
      const [result] = readResults(
        await database(`/${id}/query`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ sql, params }),
        }),
      );
      return result.results;
    };

  async function findDatabase(name = databaseName) {
    const found = readDatabases(await database("?name=" + encodeURIComponent(name)));
    return found.find((entry) => entry.name === name);
  }

  async function createDatabase() {
    try {
      return readDatabase(
        await database("", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ name: databaseName }),
        }),
      );
    } catch (error) {
      // Another checkout or a lost answer can create the database after this one looked for it.
      if (error instanceof CloudflareError && error.codes.includes(existingDatabase))
        return findDatabase();
      throw error;
    }
  }

  return {
    query,
    /** Finds the site's data without its deployment record, so also while a deployment runs. */
    async findStorage() {
      const names = storageNames(site);
      const found = await findDatabase(names.database);
      return found && { databaseId: found.uuid, filesBucketName: names.files };
    },
    async openDatabase(create: boolean) {
      const found = (await findDatabase()) ?? (create ? await createDatabase() : undefined);
      return found && query(found.uuid);
    },
    async deleteDatabase() {
      const found = await findDatabase();
      if (!found) return;
      try {
        await database("/" + found.uuid, { method: "DELETE" });
      } catch (error) {
        if (!(error instanceof CloudflareError) || error.status !== 404) throw error;
      }
      deleted = true;
    },
  };
}

/** One R2 bucket through Cloudflare's API. */
export function bucketObjects({ accountId, token }: CloudflareAuth, bucket: string) {
  const objects = `/r2/buckets/${bucket}/objects/`;
  return {
    async readObject(key: string) {
      const response = await fetch(
        `https://api.cloudflare.com/client/v4/accounts/${accountId}${objects}${key}`,
        { headers: { Authorization: `Bearer ${token}` }, redirect: "error" },
      );
      if (!response.ok) throw new Error(`Could not read ${key} from R2 (HTTP ${response.status}).`);
      return response.bytes();
    },
    async writeObject(key: string, bytes: Uint8Array) {
      await cloudflare({ accountId, token }, objects + key, {
        method: "PUT",
        body: new Blob([Buffer.from(bytes)]),
      });
    },
    /** Deletes every object whose key starts with this. */
    async deleteObjects(prefix: string) {
      const page = `/r2/buckets/${bucket}/objects?per_page=1000&prefix=${encodeURIComponent(prefix)}`;
      for (;;) {
        const found = readObjects(await cloudflare({ accountId, token }, page));
        if (!found?.length) return;
        await cloudflare({ accountId, token }, `/r2/buckets/${bucket}/objects`, {
          method: "DELETE",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(found.map(({ key }) => key)),
        });
      }
    },
  };
}
