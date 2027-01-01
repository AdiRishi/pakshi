import type { EmailMeter, Limits, WorkflowMeter } from "@repo/cloud-contract/limits";
import { refuseProjectName } from "@repo/cloud-contract/project-name";
import { UsageDays, type UsageReport } from "@repo/definition/schema";
import * as Schema from "effect/Schema";

import type { BillingReport } from "./billing.ts";
import type { SearchControl } from "./search-allowances.ts";

const id = Schema.String.check(Schema.isUUID());
const name = Schema.optionalKey(
  Schema.String.check(Schema.makeFilter((value) => refuseProjectName(value) ?? true)),
);
const revision = Schema.Int.check(Schema.isGreaterThanOrEqualTo(0));

export const UsageOwner = Schema.Struct({
  projectId: id,
  organizationId: id,
  ownership: revision,
  since: Schema.Date,
});
export type UsageOwner = typeof UsageOwner.Type;

export const UsageChange = Schema.Union([
  Schema.Struct({ kind: Schema.Literal("register"), name }),
  Schema.Struct({ kind: Schema.Literal("check"), name }),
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

export const usagePageSize = 25;
export const usageArguments = [
  Schema.Array(UsageOwner).check(Schema.isMaxLength(usagePageSize)),
  UsageDays,
] as const;

export type SearchWarning = "near" | "spent" | "paused" | null;
type Scope = "site" | "organization" | "installation";

/** Only the effective remaining capacity crosses the site boundary. */
export interface SiteSearch {
  readonly remaining: number | null;
  readonly limit: number | null;
  readonly until: number;
  readonly exception: { readonly expires: number | null; readonly inherited: number | null } | null;
  readonly limiting: readonly Scope[];
  readonly warnings: Readonly<Record<Scope, SearchWarning>>;
}

export type SiteMail = SiteSearch & {
  readonly meter: EmailMeter;
  readonly used: number | null;
  readonly refused: number | null;
  readonly combined?: boolean;
  readonly pending?: boolean;
  readonly roomAt: number | null;
};

export type FileCapacity = Omit<SiteSearch, "until"> & {
  readonly used: number | null;
  readonly reserved: number | null;
  readonly refused: number | null;
  readonly preview: boolean;
};

export type SiteAudio = SiteSearch & {
  readonly used: number | null;
  readonly refused: number | null;
};

export type SiteWorkflow = SiteSearch & {
  readonly meter: WorkflowMeter;
  readonly used: number | null;
  readonly refused: number | null;
};

export type UsageControl = {
  readonly audioAllowances: SearchControl["searchAllowances"];
  readonly audioWarnings: () => Promise<
    readonly Awaited<ReturnType<UsageControl["searchWarnings"]>>[]
  >;
  readonly workflowAllowances: (
    meter: WorkflowMeter,
    ...args: Parameters<SearchControl["searchAllowances"]>
  ) => ReturnType<SearchControl["searchAllowances"]>;
  readonly workflowWarnings: () => Promise<
    readonly (Awaited<ReturnType<UsageControl["searchWarnings"]>> & { meter: WorkflowMeter })[]
  >;
  readonly storageAllowances: SearchControl["searchAllowances"];
  readonly storageWarnings: () => Promise<
    Awaited<ReturnType<UsageControl["searchWarnings"]>> & {
      readonly previews: readonly { owner: UsageOwner; site: SearchWarning }[];
    }
  >;
  readonly initializeMail: (limits: Limits) => Promise<void>;
  readonly mailAllowances: (
    meter: EmailMeter,
    ...args: Parameters<SearchControl["searchAllowances"]>
  ) => ReturnType<SearchControl["searchAllowances"]>;
  readonly mailWarnings: () => Promise<
    readonly (Awaited<ReturnType<UsageControl["searchWarnings"]>> & { meter: EmailMeter })[]
  >;
  readonly searchWarnings: () => Promise<{
    readonly until: number;
    readonly installation: SearchWarning;
    readonly sites: readonly {
      readonly owner: UsageOwner;
      readonly site: SearchWarning;
      readonly organization: SearchWarning;
    }[];
  }>;
  readonly readBilling: (
    email: string,
    days: number,
    refresh: boolean,
  ) => Promise<BillingReport | null>;
  /** Only current, verified assignments are returned. An empty report means no observations. */
  readonly readSiteUsage: (
    owners: readonly UsageOwner[],
    days: number,
  ) => Promise<
    readonly {
      projectId: string;
      report: typeof UsageReport.Type;
      search: SiteSearch;
      audio: SiteAudio;
      mail: readonly SiteMail[];
      workflows: readonly SiteWorkflow[];
      storage: readonly FileCapacity[];
      previewStorage: readonly {
        previewId: string;
        meter: string;
        label: string;
        bytes: number;
        observedAt: number;
      }[];
      previewChecks: readonly { previewId: string; meter: string; label: string; total: number }[];
    }[]
  >;
  /** The earliest safe end of this ownership period, or null on a conflict. */
  readonly updateUsageOwner: (owner: UsageOwner, change: UsageChange) => Promise<number | null>;
  readonly suspendUnassigned: (projectId: string) => Promise<void>;
  readonly pausedTransfers: () => Promise<readonly { projectId: string; version: string }[]>;
};
