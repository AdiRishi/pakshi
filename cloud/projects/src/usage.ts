import * as Schema from "effect/Schema";

const id = Schema.String.check(Schema.isUUID());
const revision = Schema.Int.check(Schema.isGreaterThanOrEqualTo(0));

export const UsageOwner = Schema.Struct({
  projectId: id,
  organizationId: id,
  ownership: revision,
  since: Schema.Date,
});
export type UsageOwner = typeof UsageOwner.Type;

export const UsageChange = Schema.Union([
  Schema.Struct({ kind: Schema.Literal("register") }),
  Schema.Struct({ kind: Schema.Literal("check") }),
  Schema.Struct({ kind: Schema.Literal("retire") }),
  Schema.Struct({
    kind: Schema.Literal("pause"),
    version: id,
    organizationId: id,
    ownership: revision,
  }),
  Schema.Struct({ kind: Schema.Literal("finish"), version: id }),
]);
export type UsageChange = typeof UsageChange.Type;

export type UsageControl = {
  /** The earliest safe end of this ownership period, or null on a conflict. */
  readonly updateUsageOwner: (owner: UsageOwner, change: UsageChange) => Promise<number | null>;
  readonly suspendUnassigned: (projectId: string) => Promise<void>;
  readonly pausedTransfers: () => Promise<readonly { projectId: string; version: string }[]>;
};
