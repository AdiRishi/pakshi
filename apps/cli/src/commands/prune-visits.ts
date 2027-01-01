import { execFile } from "node:child_process";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";

import { keepVisitsFrom } from "@repo/definition/hosting";
import { addDays, dayOf } from "@repo/definition/time";
import * as Clock from "effect/Clock";
import * as Config from "effect/Config";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Redacted from "effect/Redacted";

import { InstallationError } from "../infra/run.ts";
import type { Answer } from "../output.ts";
import type { installation } from "./infrastructure.ts";

const { PATH, SystemRoot } = process.env;

export const pruneVisits = Effect.fnUntraced(function* (
  {
    account,
    kind,
    name,
    confirmed,
    target,
    worker,
  }: Effect.Success<ReturnType<typeof installation>>,
  bucket: string,
  scope: string | null,
) {
  if (
    scope !== null &&
    (!/^[a-zA-Z0-9_-]{1,128}$/u.test(scope) ||
      !(kind === "host"
        ? scope.startsWith(`hosted-${name}-`)
        : scope.startsWith("own-") || scope.startsWith("external-")))
  )
    return yield* new InstallationError({
      message: "Give the exact VISITS_SITE of a disconnected site in this installation.",
    });

  // A shared table can include sites whose local calendar is still on yesterday.
  const before = keepVisitsFrom(addDays(dayOf(yield* Clock.currentTimeMillis, "UTC"), -1));
  const selection = scope ? `only rows for ${scope}` : `rows with local dates before ${before}`;
  const command = `npx @pakshi/cli basin prune ${target}${scope ? ` --retire-scope ${scope}` : ""} --confirm ${worker}`;
  if (confirmed) {
    const token = yield* Config.Redacted("PAKSHI_BASIN_MAINTENANCE_TOKEN").pipe(
      Effect.mapError(
        () =>
          new InstallationError({
            message: "Set PAKSHI_BASIN_MAINTENANCE_TOKEN for this catalog and bucket.",
          }),
      ),
    );
    const home = yield* (yield* FileSystem.FileSystem).makeTempDirectoryScoped();
    const script = fileURLToPath(new URL("./visits/prune.py", import.meta.url));
    yield* Effect.tryPromise({
      try: (signal) =>
        promisify(execFile)("python3", ["-I", script, account, bucket, before, scope ?? ""], {
          signal,
          cwd: home,
          env: {
            PATH,
            SystemRoot,
            HOME: home,
            PAKSHI_BASIN_MAINTENANCE_TOKEN: Redacted.value(token),
          },
        }),
      catch: () =>
        new InstallationError({
          message: `Could not verify cleanup in ${bucket}. Check Python 3 with PyIceberg, PyArrow and pyiceberg-core, catalog access and pending writes. Repeat the same command to resume.`,
        }),
    });
  }
  return {
    text: [
      `${confirmed ? "Removed" : "Remove"} ${selection} from default.visits in ${bucket}, account ${account}.`,
      "Iceberg rewrites can incur charges. Old snapshots retain files until expiration.",
      ...(scope
        ? [
            "Disconnect the site first. Run this again after pending batches settle. Never reuse a retired scope.",
          ]
        : []),
      ...(!confirmed ? [`To proceed, run \`${command}\`.`] : []),
    ].join("\n"),
    data: {
      account,
      kind,
      name,
      bucket,
      confirmed,
      operation: "prune",
      ...(scope ? { scope } : { before }),
      ...(!confirmed && { command }),
    },
  } satisfies Answer;
}, Effect.scoped);
