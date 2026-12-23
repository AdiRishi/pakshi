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
const release = Schema.Struct({
  ...deployment.fields,
  rollback,
  unconfirmed: Schema.optionalKey(Schema.Literal(true)),
  buildId: Schema.NonEmptyString,
});
const runtime = Schema.Struct({
  versionId: Schema.NonEmptyString,
  id: Schema.NullOr(Schema.NonEmptyString),
  runId: Schema.NonEmptyString,
  fingerprint: Schema.NonEmptyString,
  buildId: Schema.NonEmptyString,
});
const ledger = Schema.Struct({
  accountId: Schema.NonEmptyString,
  name: Schema.NonEmptyString,
  owner: Schema.NonEmptyString,
  database: Schema.NullOr(
    Schema.Struct({ databaseId: Schema.NonEmptyString, databaseName: Schema.NonEmptyString }),
  ),
  runtime: Schema.NullOr(runtime),
  switching: Schema.NullOr(
    Schema.Struct({ rollback, versionId: Schema.NonEmptyString, buildId: Schema.NonEmptyString }),
  ),
  releases: Schema.Array(release),
});
type Ledger = typeof ledger.Type;
const decode = Schema.decodeUnknownSync(Schema.fromJsonString(ledger));

export interface Target {
  accountId: string;
  name: string;
}

export function openLedger(resources: DisposableStack, { accountId, name }: Target) {
  if (!/^[0-9a-f]{32}$/u.test(accountId)) throw new Error("Specify a Cloudflare account ID.");
  if (!/^[a-z0-9](?:[a-z0-9-]{0,53}[a-z0-9])?$/u.test(name)) {
    throw new Error(
      "Specify a Worker name of 1 to 55 lowercase letters, numbers or internal hyphens.",
    );
  }
  const stateDirectory = resolve(".pakshi/deployments", accountId, name);
  mkdirSync(stateDirectory, { recursive: true, mode: 0o700 });
  if (realpathSync(stateDirectory) !== stateDirectory)
    throw new Error("Deployment state cannot use symbolic links.");
  const db = resources.use(new DatabaseSync(join(stateDirectory, "ledger.sqlite")));
  try {
    // Keep the same OS lock across durable checkpoints, even while awaiting Cloudflare.
    db.exec(`PRAGMA locking_mode=EXCLUSIVE;
      BEGIN EXCLUSIVE;
      CREATE TABLE IF NOT EXISTS ledger (id INTEGER PRIMARY KEY, state TEXT NOT NULL) STRICT;
      COMMIT;`);
  } catch (error) {
    if (error instanceof Error && "errcode" in error && error.errcode === 5) {
      throw new Error(`Another deployment is running for ${name}.`);
    }
    throw error;
  }
  const row = db.prepare("SELECT state FROM ledger WHERE id=1").get();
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
  const file = lstatSync(headerFile);
  if (!file.isFile() || (file.mode & 0o777) !== 0o600)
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
    save,
  };
}
