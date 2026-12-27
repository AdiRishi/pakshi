import { createHash } from "node:crypto";

import type { R2Object } from "@cloudflare/workers-types";
import { erasedIds } from "@repo/accounts/runtime";
import { DeploymentApi, OrderRefused } from "@repo/definition/deployment-api";
import {
  accessRevision,
  blockRevision,
  ownFolder,
  readStaffGrantsSql,
  staffRevision,
} from "@repo/definition/hosting";
import * as Effect from "effect/Effect";
import * as HttpApiBuilder from "effect/http-api/HttpApiBuilder";
import * as HttpServerRequest from "effect/http/HttpServerRequest";
import * as HttpServerResponse from "effect/http/HttpServerResponse";

import { backupSource, supportedBy, wantedFiles } from "../backup/source.ts";
import { Bindings, SiteObject, Versions } from "../bindings.ts";
import { localTools } from "../local.ts";
import { modules } from "../modules.ts";

const about = Effect.gen(function* () {
  const { storage } = yield* SiteObject;
  const local = localTools(yield* Bindings);
  const supported = supportedBy(local ? [...modules, local.simulation] : modules);
  return { version: (yield* Versions).own, ...backupSource(storage), supported };
});
const listFiles = Effect.gen(function* () {
  const { storage } = yield* SiteObject;
  return wantedFiles(storage, backupSource(storage).rules.files);
});

const receipt = ({ key, size, checksums }: R2Object) => ({
  key,
  bytes: size,
  sha256: checksums.toJSON().sha256 ?? null,
});

const findKnown = Effect.fnUntraced(function* (keys: readonly string[]) {
  const { FILES } = yield* Bindings;
  const found = yield* Effect.forEach(
    keys,
    (key) =>
      Effect.map(
        Effect.promise(() => FILES.head(key)),
        (file) => (file ? [receipt(file)] : []),
      ),
    { concurrency: 6 },
  );
  return found.flat();
});

const read = Effect.fnUntraced(function* (key: string) {
  const { FILES } = yield* Bindings;
  const file = yield* Effect.promise(() => FILES.get(key));
  if (!file) return HttpServerResponse.text("There is no such file.", { status: 410 });
  return HttpServerResponse.raw(file.body, { headers: { "Content-Length": String(file.size) } });
});

const write = Effect.fnUntraced(function* (
  key: string,
  sha256: string,
  request: HttpServerRequest.HttpServerRequest,
) {
  // The folder of a backup can come from anybody, and a file there would open the site for them.
  if (key.startsWith(ownFolder))
    return yield* new OrderRefused({ refused: `No file of a site can be called ${key}.` });
  const { body } = yield* Effect.orDie(HttpServerRequest.toWeb(request));
  const { FILES } = yield* Bindings;
  const unconfirmed = () =>
    new OrderRefused({
      refused: `Could not verify the upload of ${key}. Check the backup and retry the restore.`,
    });
  const created = yield* Effect.tryPromise({
    try: () => FILES.put(key, body, { sha256, onlyIf: { etagDoesNotMatch: "*" } }),
    catch: unconfirmed,
  });
  // R2 may have accepted an earlier attempt whose reply was lost.
  const stored = created ?? (yield* Effect.promise(() => FILES.head(key)));
  if (!stored) return yield* unconfirmed();
  return receipt(stored);
});

export const backupCalls = HttpApiBuilder.group(DeploymentApi, "backup", (calls) =>
  calls
    .handle("about", () => about)
    .handle("erased", ({ query }) =>
      Effect.gen(function* () {
        const {
          storage: { sql },
        } = yield* SiteObject;
        const tables = new Set(
          sql
            .exec<{ name: string }>("SELECT name FROM sqlite_schema WHERE type='table'")
            .toArray()
            .map((row) => row.name),
        );
        const source = tables.has("pakshi_backups")
          ? sql.exec<{ source: string }>("SELECT source FROM pakshi_backups").toArray()[0]?.source
          : null;
        const files = tables.has("files_erased")
          ? sql
              .exec<{ id: string }>("SELECT id FROM files_erased")
              .toArray()
              .map(({ id }) => "files/" + id)
          : [];
        const grants = tables.has("staff_users")
          ? sql.exec<{ entry: string }>(readStaffGrantsSql).toArray()
          : [];
        const entries = (statement: string) => sql.exec<{ entry: string }>(statement);
        return {
          source: source ?? null,
          accessRevision:
            query.restore && tables.has("access_grants")
              ? accessRevision(entries, createHash("sha256"))
              : null,
          ...(query.restore &&
            tables.has("accounts") && {
              blockRevision: blockRevision(entries, createHash("sha256")),
            }),
          staffRevision: yield* Effect.promise(() => staffRevision(grants)),
          accounts: yield* Effect.orDie(erasedIds),
          files,
        };
      }),
    )
    .handle("listFiles", () => listFiles)
    .handle("knownFiles", ({ payload }) => findKnown(payload))
    .handle("readFile", ({ query }) => read(query.key))
    .handle("writeFile", ({ query, request }) => write(query.key, query.sha256, request)),
);
