import { RuntimeConfig } from "@repo/module-plan";
import { makeBucketState, type BucketObjects } from "alchemy/State/BucketState";
import { StateStoreError, type StateService } from "alchemy/State/State";
import { makeSealingCodec, StateEncryption } from "alchemy/State/StateEncryption";
import * as Data from "effect/Data";
import * as Effect from "effect/Effect";
import * as Redacted from "effect/Redacted";
import * as Schedule from "effect/Schedule";
import * as Schema from "effect/Schema";

import { attempt, DeploymentError } from "./attempt.ts";
import type { Host } from "./host.ts";
import { Settings } from "./settings.ts";

/** Runs one statement in the site's deployment database. */
export type Query = (sql: string, ...params: string[]) => Promise<readonly Schema.Json[]>;

export const stage = "production";

const tables = `
CREATE TABLE IF NOT EXISTS alchemy (
  key TEXT PRIMARY KEY, version TEXT NOT NULL, body TEXT NOT NULL
) STRICT;
CREATE TABLE IF NOT EXISTS releases (
  deployment INTEGER PRIMARY KEY, build_id TEXT NOT NULL,
  revision TEXT NOT NULL, config TEXT NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('pending', 'live', 'cancelled')),
  rollback INTEGER NOT NULL
) STRICT;
CREATE TABLE IF NOT EXISTS settings (
  id INTEGER PRIMARY KEY CHECK (id = 1), value TEXT NOT NULL
) STRICT;`;

const keys = Schema.decodeUnknownSync(Schema.Array(Schema.Struct({ key: Schema.String })));
const entries = Schema.decodeUnknownSync(
  Schema.Array(Schema.Struct({ version: Schema.String, text: Schema.String })),
);
const holders = Schema.decodeUnknownSync(Schema.Array(Schema.Struct({ token: Schema.String })));
const versions = Schema.decodeUnknownSync(Schema.Array(Schema.Struct({ version: Schema.String })));

interface Sealing {
  readonly seal: (text: string) => Promise<string>;
  readonly open: (text: string) => Promise<string>;
}

const readable: Sealing = { seal: async (text) => text, open: async (text) => text };

/**
 * Seals whole rows. Alchemy could seal the secrets in its own state, but it also saves each
 * Worker's bindings, and the secrets among those stay in plain text.
 */
export const sealing = Effect.fnUntraced(function* (name: string) {
  const codec = makeSealingCodec(yield* StateEncryption);
  const scope = { stack: name, stage };
  return {
    seal: (text) => Effect.runPromise(codec.encode(scope, Redacted.make(text))),
    open: async (text) => {
      const opened = codec.decode<Redacted.Redacted<string>>(scope, text, "the deployment record");
      return Redacted.value(await Effect.runPromise(opened));
    },
  } satisfies Sealing;
});

const leaseKey = (name: string) => `${name}/${stage}/__lease__.json`;

// Alchemy's bucket store adds a lease to every stage, so two deployments of a site can't overlap.
function stateObjects(query: Query, name: string, sealed: Sealing): BucketObjects {
  // The lease holds no secret, and the database itself compares it.
  const seal = async (key: string, text: string) =>
    key === leaseKey(name) ? text : sealed.seal(text);
  const open = async (key: string, text: string) =>
    key === leaseKey(name) ? text : sealed.open(text);
  const attemptState = <A>(run: () => Promise<A>) =>
    Effect.tryPromise({
      try: run,
      catch: (cause) =>
        new StateStoreError({
          message: "Could not reach the deployment database.",
          ...(cause instanceof Error && { cause }),
        }),
    });
  const listKeys = async (prefix: string) =>
    keys(await query("SELECT key FROM alchemy WHERE substr(key, 1, length(?1)) = ?1", prefix)).map(
      ({ key }) => key,
    );
  return {
    listKeys: (prefix) => attemptState(() => listKeys(prefix)),
    listChildren: (prefix) =>
      attemptState(async () => {
        const children = new Set<string>();
        for (const key of await listKeys(prefix)) {
          const [child, ...rest] = key.slice(prefix.length).split("/");
          if (child && rest.length) children.add(child);
        }
        return [...children];
      }),
    read: (key) =>
      attemptState(async () => {
        const [found] = entries(
          await query("SELECT version, body AS text FROM alchemy WHERE key = ?", key),
        );
        return found && { ...found, text: await open(key, found.text) };
      }),
    write: (key, text, condition) =>
      attemptState(async () => {
        const body = await seal(key, text);
        // A repeated write finds its own version, so it must count as written.
        const version = crypto.randomUUID();
        const insert =
          "INSERT INTO alchemy (key, version, body) VALUES (?1, ?2, ?3) ON CONFLICT DO";
        const rows = !condition
          ? await query(
              insert + " UPDATE SET version = ?2, body = ?3 RETURNING version",
              key,
              version,
              body,
            )
          : "ifAbsent" in condition
            ? await query(
                insert + " UPDATE SET version = ?2 WHERE version = ?2 RETURNING version",
                key,
                version,
                body,
              )
            : await query(
                "UPDATE alchemy SET version = ?2, body = ?3 WHERE key = ?1 AND version IN (?4, ?2) RETURNING version",
                key,
                version,
                body,
                condition.ifVersion,
              );
        return versions(rows)[0]?.version;
      }),
    delete: (key, version) =>
      attemptState(async () => {
        await (version === undefined
          ? query("DELETE FROM alchemy WHERE key = ?", key)
          : query("DELETE FROM alchemy WHERE key = ? AND version = ?", key, version));
      }),
    deleteMany: (selected) =>
      attemptState(async () => {
        await query(
          "DELETE FROM alchemy WHERE key IN (SELECT value FROM json_each(?))",
          JSON.stringify(selected),
        );
      }),
  };
}

export interface Release {
  readonly deployment: number;
  readonly buildId: string;
  readonly revision: string;
  readonly config: RuntimeConfig;
  readonly status: "pending" | "live" | "cancelled";
  readonly rollback: boolean;
}
const releaseRow: Schema.Decoder<Release> = Schema.Struct({
  deployment: Schema.Int,
  buildId: Schema.NonEmptyString,
  revision: Schema.NonEmptyString,
  config: Schema.fromJsonString(RuntimeConfig),
  status: Schema.Literals(["pending", "live", "cancelled"]),
  rollback: Schema.BooleanFromBit,
});
export type ReleaseSwitch = Pick<Release, "deployment" | "buildId" | "revision">;
const readReleases = Schema.decodeUnknownSync(Schema.Array(releaseRow));
const settings = Schema.decodeUnknownSync(Schema.Array(Schema.Struct({ value: Schema.String })));
const encodeSettings = Schema.encodeSync(Schema.fromJsonString(Settings));
const decodeSettings = Schema.decodeUnknownSync(Schema.fromJsonString(Settings));

export class Replaced extends Data.TaggedError("Replaced") {
  override readonly message =
    "Another pakshi command took over this site while this one was paused. Check what is live with `pakshi inspect` before you run this one again.";
}

/** Only the settings that a site's last deployment had. This takes no lease. */
export async function readSettings(query: Query, { open }: Pick<Sealing, "open">) {
  const [saved] = settings(await query("SELECT value FROM settings WHERE id = 1"));
  return saved && decodeSettings(await open(saved.value));
}

/** `hold` fails once another deployment has taken the lease, so a slow one can't overwrite it. */
function deploymentHistory(query: Query, hold: () => Promise<void>, { seal, open }: Sealing) {
  return {
    releases: async (): Promise<readonly Release[]> =>
      readReleases(
        await query(`SELECT deployment, build_id AS buildId, revision, config, status, rollback
        FROM releases ORDER BY deployment`),
      ),
    settings: () => readSettings(query, { open }),
    async start(
      { deployment, buildId, revision, rollback }: ReleaseSwitch & Pick<Release, "rollback">,
      config: string,
    ) {
      await hold();
      const rows = await query(
        `INSERT INTO releases VALUES (?1, ?2, ?3, ?4, 'pending', ?5)
          ON CONFLICT DO UPDATE SET status = status WHERE build_id = ?2 AND status = 'pending'
          RETURNING deployment`,
        String(deployment),
        buildId,
        revision,
        config,
        String(Number(rollback)),
      );
      if (!rows.length) throw new Replaced();
    },
    async finish(
      { deployment, buildId }: Pick<Release, "deployment" | "buildId">,
      status: "live" | "cancelled",
    ) {
      await hold();
      const rows = await query(
        `UPDATE releases SET status = ?1
          WHERE deployment = ?2 AND build_id = ?3 AND status IN ('pending', ?1)
          RETURNING deployment`,
        status,
        String(deployment),
        buildId,
      );
      if (!rows.length) throw new Replaced();
    },
    async saveSettings(value: Settings) {
      await hold();
      await query(
        "INSERT INTO settings VALUES (1, ?1) ON CONFLICT DO UPDATE SET value = ?1",
        await seal(encodeSettings(value)),
      );
    },
  };
}

const locked = (error: StateStoreError) => error.message.startsWith("another deploy holds");

/** Alchemy uses its state before and after each resource, so `hold` also stops those changes. */
function guarded(state: StateService, hold: () => Promise<void>): StateService {
  const held = Effect.mapError(
    attempt(hold),
    ({ message, cause }) =>
      new StateStoreError({ message, ...(cause instanceof Error && { cause }) }),
  );
  return {
    ...state,
    get: (request) => Effect.andThen(held, state.get(request)),
    getReplacedResources: (request) => Effect.andThen(held, state.getReplacedResources(request)),
    set: (request) => Effect.andThen(held, state.set(request)),
    delete: (request) => Effect.andThen(held, state.delete(request)),
    deleteStack: (request) => Effect.andThen(held, state.deleteStack(request)),
    list: (request) => Effect.andThen(held, state.list(request)),
    getOutput: (request) => Effect.andThen(held, state.getOutput(request)),
    setOutput: (request) => Effect.andThen(held, state.setOutput(request)),
  };
}

/** Holds the site's deployment lease until the surrounding scope closes. */
export const openStore = Effect.fnUntraced(function* (
  name: string,
  query: Query,
  mode: "create" | "existing",
  encryption: Host["encryption"],
) {
  const existing = new Set(
    (yield* attempt(() =>
      query(
        "SELECT name AS key FROM sqlite_schema WHERE type = 'table' AND name NOT LIKE '\\_cf%' ESCAPE '\\'",
      ).then(keys),
    )).map(({ key }) => key),
  );
  const ours = ["alchemy", "releases", "settings"].every((table) => existing.has(table));
  if (!ours && (existing.size || mode === "existing"))
    return yield* new DeploymentError({
      message: `The database ${name}-deploy does not belong to Pakshi. Choose another site name.`,
    });
  yield* attempt(() => query(tables));
  const sealed = encryption ? yield* Effect.provide(sealing(name), encryption) : readable;
  const state = yield* makeBucketState({
    id: "pakshi-d1",
    label: "Pakshi",
    objects: Effect.succeed(stateObjects(query, name, sealed)),
  });
  // A stopped deployment's lease expires after a minute.
  const check = state.getOutput({ stack: name, stage });
  yield* check.pipe(
    Effect.retry({ while: locked, schedule: Schedule.spaced("2 seconds"), times: 45 }),
    Effect.mapError((error) =>
      locked(error)
        ? new DeploymentError({ message: `Another deployment is running for ${name}.` })
        : error,
    ),
  );
  const holder = async () =>
    holders(
      await query(
        "SELECT json_extract(body, '$.token') AS token FROM alchemy WHERE key = ?",
        leaseKey(name),
      ),
    )[0]?.token;
  const mine = yield* attempt(holder);
  const hold = async () => {
    await Effect.runPromise(
      check.pipe(
        Effect.mapError((error) => (error.message.includes("was lost") ? new Replaced() : error)),
      ),
    );
    // Alchemy trusts its last check for five seconds, so it can miss that the lease was lost.
    const token = await holder();
    if (!token || token !== mine) throw new Replaced();
  };
  return {
    state: guarded(state, hold),
    hold,
    history: deploymentHistory(query, hold, sealed),
  };
});
