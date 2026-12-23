import { BackfillProgress, ReferenceFields, ReferenceTransform } from "@repo/migrations/backfills";
import { loadBuild } from "@repo/site-build";
import * as Schema from "effect/Schema";

import { openLedger, type Target } from "./ledger.ts";
import { storageHost, verifiedStorage } from "./storage.ts";
import { connect, workerHost } from "./workers.ts";

const readFields = Schema.decodeUnknownSync(ReferenceFields);
const validTransform = Schema.is(ReferenceTransform);
const readProgress = Schema.decodeUnknownSync(BackfillProgress, { onExcessProperty: "error" });

export async function backfill(
  target: Target & ReferenceFields,
  host = { ...workerHost, ...storageHost },
) {
  const fields = readFields(target);
  using resources = new DisposableStack();
  const ledger = openLedger(resources, target, "existing");
  const { releases, switching, upgrading, backfills = [] } = ledger.state;
  const current = releases.at(-1);
  if (!current || current.unconfirmed || switching || upgrading)
    throw new Error("Confirm the standalone deployment before running a backfill.");
  const live = await loadBuild(current.buildId);
  if (!live.config.content) throw new Error("The live site does not use Content.");

  const pin = backfills.find(({ id }) => id === fields.id);
  const build = pin && pin.buildId !== live.id ? await loadBuild(pin.buildId) : live;
  const path = `migrations/${fields.id}.mjs`;
  const file = build.source.find((file) => file.path === path);
  if (!file) throw new Error(`Missing ${path} in build ${build.id}.`);
  const script = new TextDecoder("utf-8", { fatal: true }).decode(file.bytes);
  const transform = { ...fields, script };
  if (!validTransform(transform)) throw new Error(`Invalid or oversized Worker in ${path}.`);

  const { auth, staff, headers, verify } = await connect(ledger, host);
  await verify(target.name, current);
  await verifiedStorage(auth, ledger, live.config, host);
  // A lost response can leave the first batch committed in D1.
  if (!pin) ledger.save({ backfills: [...backfills, { id: fields.id, buildId: build.id }] });
  const response = await host.fetch(new URL("schema/backfill", staff), {
    method: "POST",
    headers,
    body: JSON.stringify(transform),
    redirect: "error",
    signal: AbortSignal.timeout(30_000),
  });
  if (response.status === 404) throw new Error("Upgrade the Runtime before running a backfill.");
  if (response.status === 400) throw new Error(await response.text());
  if (!response.ok) throw new Error(`Backfill ${fields.id} failed with HTTP ${response.status}.`);
  return { id: fields.id, buildId: build.id, ...readProgress(await response.json()) };
}
