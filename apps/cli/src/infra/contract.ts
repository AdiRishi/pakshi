import * as Schema from "effect/Schema";

import { HostedInput } from "../hosted-workers.ts";

export const operations = ["plan", "apply", "destroy", "prune"] as const;

const target = {
  account: Schema.NonEmptyString,
  name: Schema.NonEmptyString,
};
const recoveredId = Schema.optionalKey(Schema.NonEmptyString);
export const BasinRecovery = Schema.Struct({
  catalog: recoveredId,
  stream: recoveredId,
  sink: recoveredId,
  pipeline: recoveredId,
});
export const Basin = Schema.Struct({
  ...target,
  stack: Schema.Literal("basin"),
  recover: Schema.optionalKey(BasinRecovery),
  kind: Schema.Literals(["host", "site"]),
  action: Schema.Literals([...operations, "install", "preview-destroy"]),
});
export type Basin = typeof Basin.Type;

export const Directory = Schema.Struct({ directory: Schema.NonEmptyString });
const host = { ...target, kind: Schema.Literal("host") };
export const Request = Schema.Union([
  Basin,
  Schema.Struct({
    ...target,
    stack: Schema.Literal("upgrade"),
    kind: Schema.Literals(["host", "site"]),
  }),
  Schema.Struct({
    ...host,
    stack: Schema.Literal("storage"),
    initialize: Schema.Boolean,
    existingStorage: Schema.NullOr(Directory),
  }),
  Schema.Struct({
    ...host,
    stack: Schema.Literals(["engine", "edge"]),
    input: HostedInput,
    updating: Schema.Boolean,
  }),
  Schema.Struct({
    ...host,
    stack: Schema.Literal("network"),
    zoneId: Schema.String,
    sitesDomain: Schema.String,
    hostname: Schema.String,
    customerDomains: Schema.Boolean,
    existing: Schema.Array(Schema.String),
  }),
]);
export type Request = typeof Request.Type;

const installationPrefix = (kind: Request["kind"], name: string) => `pakshi-${kind}-${name}`;
export const stateWorker = (kind: Request["kind"], name: string) =>
  `${installationPrefix(kind, name)}-state`;

export function basinNames(kind: Basin["kind"], name: string) {
  const bucket = `${installationPrefix(kind, name)}-visits`;
  const legacy = bucket.replaceAll("-", "_");
  return {
    worker: stateWorker(kind, name),
    bucket,
    catalog: bucket,
    legacy,
    stream: `${legacy}_v2`,
    sink: `${legacy}_out`,
    pipeline: `${legacy}_load`,
    reports: `${installationPrefix(kind, name)}-reports`,
  };
}

const Change = Schema.Literals(["create", "noop", "update", "delete", "resume"]);
export const BasinChanges = Schema.Struct({
  bucket: Change,
  stream: Change,
  catalog: Change,
  sink: Change,
  pipeline: Change,
  reports: Change,
  legacy: Schema.optionalKey(Change),
});

export const Applied = Schema.Struct({ applied: Schema.Literal(true) });
export const Failure = Schema.Struct({
  error: Schema.Literals(["occupied", "unsafe", "notEmpty", "credentials", "failed"]),
});
export type Outcome =
  | typeof BasinChanges.Type
  | typeof Directory.Type
  | typeof Applied.Type
  | typeof Failure.Type;
