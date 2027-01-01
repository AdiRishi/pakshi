import { createHash } from "node:crypto";

import type { R2Object } from "@cloudflare/workers-types";
import { erasedIds } from "@repo/accounts/runtime";
import { DeploymentApi, OrderRefused } from "@repo/definition/deployment-api";
import {
  accessRevision,
  blockRevision,
  ownFolder,
  readStaffGrantsSql,
  readStaffScopesSql,
  staffRevision,
} from "@repo/definition/hosting";
import * as Effect from "effect/Effect";
import * as HttpApiBuilder from "effect/http-api/HttpApiBuilder";
import * as HttpServerRequest from "effect/http/HttpServerRequest";
import * as HttpServerResponse from "effect/http/HttpServerResponse";

import { backupSource, supportedBy, wantedFiles } from "../backup/source.ts";
import { Bindings, SiteObject, Versions } from "../bindings.ts";
import { modulesFor } from "../modules.ts";
import { fileAccounting } from "../storage-usage.ts";

const about = Effect.gen(function* () {
  const { storage } = yield* SiteObject;
  const supported = supportedBy(modulesFor(yield* Bindings));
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
  const bound = yield* Bindings;
  const { FILES } = bound;
  const unconfirmed = () =>
    new OrderRefused({
      refused: `Could not verify the upload of ${key}. Check the backup and retry the restore.`,
    });
  const original = key.startsWith("files/") && !key.slice(6).includes("/") ? key.slice(6) : null;
  const accounting = original ? fileAccounting(bound) : null;
  if (original && accounting) {
    const existing = yield* Effect.promise(() => FILES.head(key));
    if (existing) return receipt(existing);
    const bytes = Number(request.headers["content-length"]);
    if (!Number.isSafeInteger(bytes) || bytes <= 0) return yield* unconfirmed();
    const result = yield* Effect.tryPromise({
      try: () => accounting.reserve(original, bytes),
      catch: unconfirmed,
    });
    if (result !== "reserved")
      return yield* new OrderRefused({
        refused:
          "Could not reserve storage for the restored file. Check the destination's limits and retry.",
      });
  }
  const created = yield* Effect.tryPromise({
    try: () => FILES.put(key, body, { sha256, onlyIf: { etagDoesNotMatch: "*" } }),
    catch: unconfirmed,
  });
  // R2 may have accepted an earlier attempt whose reply was lost.
  const stored = created ?? (yield* Effect.promise(() => FILES.head(key)));
  if (!stored) return yield* unconfirmed();
  if (original && accounting)
    yield* Effect.tryPromise(() => accounting.retain(original, stored.size)).pipe(Effect.ignore);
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
        const entries = (statement: string) => sql.exec<{ entry: string }>(statement);
        const grants = tables.has("staff_users")
          ? [
              ...entries(readStaffGrantsSql),
              ...entries(readStaffScopesSql(tables.has("staff_active_scopes"))),
            ]
          : [];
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
          staffRevision: yield* Effect.promise(() =>
            staffRevision(grants.map(({ entry }) => entry)),
          ),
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
