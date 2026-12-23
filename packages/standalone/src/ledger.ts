import { randomUUID } from "node:crypto";
import {
  lstatSync,
  mkdirSync,
  readFileSync,
  realpathSync,
  renameSync,
  writeFileSync,
} from "node:fs";
import { join, resolve } from "node:path";
import { DatabaseSync } from "node:sqlite";

import * as Schema from "effect/Schema";

const deployment = Schema.Struct({ id: Schema.NonEmptyString, versionId: Schema.NonEmptyString });
export type Deployment = typeof deployment.Type;

const rollback = Schema.optionalKey(Schema.Literal(true));
const selection = {
  buildId: Schema.NonEmptyString,
  schema: Schema.optionalKey(Schema.String.check(Schema.isPattern(/^[a-f0-9]{64}$/u))),
  rollback,
};
const release = Schema.Struct({
  ...deployment.fields,
  ...selection,
  unconfirmed: Schema.optionalKey(Schema.Literal(true)),
});
const runtimeFields = {
  workflows: Schema.optionalKey(Schema.Literal(true)),
  siteAuth: Schema.optionalKey(Schema.Literal(true)),
  versionId: Schema.NonEmptyString,
  id: Schema.NullOr(Schema.NonEmptyString),
  runId: Schema.NonEmptyString,
  buildId: Schema.NonEmptyString,
};
const runtime = Schema.Union([
  Schema.Struct({
    ...runtimeFields,
    major: Schema.Natural,
    sdk: Schema.Literals(["legacy", "modules-v2"]),
    providerFingerprint: Schema.NonEmptyString,
  }),
  Schema.Struct({ ...runtimeFields, fingerprint: Schema.NonEmptyString }),
]);
export type Runtime = typeof runtime.Type;
const ledger = Schema.Struct({
  accountId: Schema.NonEmptyString,
  name: Schema.NonEmptyString,
  owner: Schema.NonEmptyString,
  database: Schema.NullOr(
    Schema.Struct({ databaseId: Schema.NonEmptyString, databaseName: Schema.NonEmptyString }),
  ),
  runtime: Schema.NullOr(runtime),
  upgrades: Schema.optionalKey(Schema.Natural),
  backfills: Schema.optionalKey(
    Schema.Array(Schema.Struct({ id: Schema.NonEmptyString, buildId: Schema.NonEmptyString })),
  ),
  upgrading: Schema.optionalKey(
    Schema.NullOr(
      Schema.Struct({
        versionId: Schema.NonEmptyString,
        id: Schema.NullOr(Schema.NonEmptyString),
        bindingsOnly: Schema.optionalKey(Schema.Literal(true)),
      }),
    ),
  ),
  siteTarget: Schema.optionalKey(Schema.NullOr(Schema.NonEmptyString)),
  siteBinding: Schema.optionalKey(Schema.NullOr(deployment)),
  domain: Schema.optionalKey(
    Schema.NullOr(
      Schema.Struct({
        hostname: Schema.NonEmptyString,
        zoneId: Schema.NonEmptyString,
        providerId: Schema.NonEmptyString,
      }),
    ),
  ),
  switching: Schema.NullOr(Schema.Struct({ ...selection, versionId: Schema.NonEmptyString })),
  releases: Schema.Array(release),
});
type Ledger = typeof ledger.Type;
const decode = Schema.decodeUnknownSync(Schema.fromJsonString(ledger));

export interface Target {
  accountId: string;
  name: string;
}

export function verifyDeployment(
  worker: string,
  deployed: Deployment | null,
  expected?: Deployment,
) {
  if (deployed?.id !== expected?.id || deployed?.versionId !== expected?.versionId)
    throw new Error(
      `Deployment changed outside this ledger for ${worker}. Refusing to overwrite it.`,
    );
}

export function openLedger(
  resources: DisposableStack,
  { accountId, name }: Target,
  mode: "create" | "existing" = "create",
) {
  if (!/^[0-9a-f]{32}$/u.test(accountId)) throw new Error("Specify a Cloudflare account ID.");
  if (!/^[a-z0-9](?:[a-z0-9-]{0,53}[a-z0-9])?$/u.test(name)) {
    throw new Error(
      "Specify a Worker name of 1 to 55 lowercase letters, numbers or internal hyphens.",
    );
  }
  const stateDirectory = resolve(".pakshi/deployments", accountId, name);
  const path = join(stateDirectory, "ledger.sqlite");
  const file = lstatSync(path, { throwIfNoEntry: false });
  if (file && !file.isFile()) throw new Error("The deployment ledger must be a regular file.");
  if (!file && mode === "existing")
    throw new Error(`No deployment ledger for ${name} in this directory.`);
  if (mode === "create") mkdirSync(stateDirectory, { recursive: true, mode: 0o700 });
  if (realpathSync(stateDirectory) !== stateDirectory)
    throw new Error("Deployment state cannot use symbolic links.");
  const db = resources.use(new DatabaseSync(path));
  try {
    // Keep the same OS lock across durable checkpoints, even while awaiting Cloudflare.
    db.exec("PRAGMA locking_mode=EXCLUSIVE; BEGIN EXCLUSIVE;");
    if (mode === "create")
      db.exec(
        "CREATE TABLE IF NOT EXISTS ledger (id INTEGER PRIMARY KEY, state TEXT NOT NULL) STRICT;",
      );
    db.exec("COMMIT;");
  } catch (error) {
    if (error instanceof Error && "errcode" in error && error.errcode === 5) {
      throw new Error(`Another deployment is running for ${name}.`);
    }
    throw error;
  }
  const row = db.prepare("SELECT state FROM ledger WHERE id=1").get();
  if (!row && mode === "existing") throw new Error(`No saved deployment for ${name}.`);
  let state: Ledger = row
    ? decode(row.state)
    : {
        accountId,
        name,
        owner: randomUUID(),
        database: null,
        runtime: null,
        switching: null,
        releases: [],
      };
  if (state.accountId !== accountId || state.name !== name)
    throw new Error("Deployment state belongs to a different account or site.");

  const headerFile = join(stateDirectory, "staff.header");
  if (!row) {
    const temporary = join(stateDirectory, randomUUID());
    writeFileSync(temporary, `Authorization: Bearer ${randomUUID()}`, { flag: "wx", mode: 0o600 });
    renameSync(temporary, headerFile);
    save({});
  }
  const header = lstatSync(headerFile);
  if (!header.isFile() || (header.mode & 0o777) !== 0o600)
    throw new Error("The staff header must be a private file with mode 0600.");
  const staffToken = /^Authorization: Bearer ([a-f0-9-]{36})$/u.exec(
    readFileSync(headerFile, "utf8"),
  )?.[1];
  if (!staffToken) throw new Error("The stored staff header is invalid.");

  function save(change: Partial<Ledger>) {
    state = { ...state, ...change };
    db.prepare("INSERT OR REPLACE INTO ledger VALUES (1, ?)").run(JSON.stringify(state));
  }

  return {
    stateDirectory,
    headerFile,
    staffToken,
    get state() {
      return state;
    },
    get deployment() {
      return state.releases.length + (state.upgrades ?? 0);
    },
    save,
  };
}
