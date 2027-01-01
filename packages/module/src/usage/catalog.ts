import type { Submission, Verification } from "../turnstile.ts";

type Measurement = {
  readonly feature: string;
  readonly label: string;
  readonly producer: string;
  readonly visibility: "site" | "installation";
} & (
  | { readonly aggregation: "total"; readonly unit: "events" | "requests" | "seconds" | "messages" }
  | { readonly aggregation: "gauge"; readonly unit: "bytes" }
  | { readonly aggregation: "total"; readonly unit: "bytes"; readonly provider?: "basin.scanned" }
);

const verification = (label: string) =>
  ({
    feature: "Turnstile",
    label,
    producer: "turnstile",
    visibility: "site",
    aggregation: "total",
    unit: "requests",
  }) as const;

const inventory = (feature: string, label: string) =>
  ({
    feature,
    label,
    producer: "inventory",
    visibility: "site",
    aggregation: "gauge",
    unit: "bytes",
  }) as const;

const submissions = {
  "turnstile.email.verified": verification("Email code requests verified"),
  "turnstile.email.rejected": verification("Email code requests rejected"),
  "turnstile.email.expired": verification("Email code requests with expired or reused tokens"),
  "turnstile.email.unavailable": verification("Email code requests without a verification service"),
  "turnstile.email.limited": verification("Email code requests rate limited"),
  "turnstile.form.verified": verification("Public forms verified"),
  "turnstile.form.rejected": verification("Public forms rejected"),
  "turnstile.form.expired": verification("Public forms with expired or reused tokens"),
  "turnstile.form.unavailable": verification("Public forms without a verification service"),
  "turnstile.form.limited": verification("Public forms rate limited"),
  "turnstile.action.verified": verification("Actions verified"),
  "turnstile.action.rejected": verification("Actions rejected"),
  "turnstile.action.expired": verification("Actions with expired or reused tokens"),
  "turnstile.action.unavailable": verification("Actions without a verification service"),
  "turnstile.action.limited": verification("Actions rate limited"),
} satisfies Record<`turnstile.${Submission}.${Verification}`, Measurement>;

/** Only a compressed scan count can explain the provider's scanned bytes. */
export const measurements = {
  ...submissions,
  "analytics.events": {
    feature: "analytics",
    label: "Rows accepted by the stream",
    producer: "reporting",
    visibility: "site",
    aggregation: "total",
    unit: "events",
  },
  "analytics.ingested": {
    feature: "analytics",
    label: "Accepted JSON payload",
    producer: "reporting",
    visibility: "site",
    aggregation: "total",
    unit: "bytes",
  },
  "analytics.queries": {
    feature: "analytics",
    label: "Basin SQL attempts",
    producer: "reporting",
    visibility: "site",
    aggregation: "total",
    unit: "requests",
  },
  "analytics.scanned": {
    feature: "analytics",
    label: "Compressed data scanned",
    producer: "reporting",
    visibility: "site",
    aggregation: "total",
    unit: "bytes",
    provider: "basin.scanned",
  },
  "workflow.started": {
    feature: "workflows",
    label: "Workflow start attempts",
    producer: "workflows",
    visibility: "site",
    aggregation: "total",
    unit: "requests",
  },
  "workflow.restarted": {
    feature: "workflows",
    label: "Workflow restart attempts",
    producer: "workflows",
    visibility: "site",
    aggregation: "total",
    unit: "requests",
  },
  "jobs.started": {
    feature: "jobs",
    label: "Runtime job attempts",
    producer: "runtime",
    visibility: "site",
    aggregation: "total",
    unit: "events",
  },
  "search.remote": {
    feature: "search",
    label: "Remote search attempts",
    producer: "search",
    visibility: "site",
    aggregation: "total",
    unit: "requests",
  },
  "email.attempted": {
    feature: "email",
    label: "Email attempts",
    producer: "delivery",
    visibility: "site",
    aggregation: "total",
    unit: "messages",
  },
  "email.accepted": {
    feature: "email",
    label: "Messages accepted by the provider",
    producer: "delivery",
    visibility: "site",
    aggregation: "total",
    unit: "messages",
  },
  "audio.submitted": {
    feature: "transcription",
    label: "Audio submitted",
    producer: "transcription",
    visibility: "site",
    aggregation: "total",
    unit: "seconds",
  },
  "files.stored": inventory("files", "Managed file storage"),
  "files.reserved": inventory("files", "Reserved upload space"),
  "files.variants": inventory("files", "Image variants"),
  "backups.stored": inventory("backups", "Nightly backups"),
  "database.stored": inventory("database", "Site database"),
  "builds.stored": inventory("deployments", "Hosted builds"),
} as const satisfies Record<string, Measurement>;

export type Catalog = typeof measurements;
export type Meter = keyof Catalog;

export type Reading = {
  [M in Meter]: {
    readonly meter: M;
    readonly unit: Catalog[M]["unit"];
    readonly version: number;
    readonly observedAt: number;
    readonly coverage: "complete" | "partial";
  } & (Catalog[M]["aggregation"] extends "total"
    ? { readonly total: number }
    : {
        readonly current: number;
        readonly peak: number;
        /** The integral over this interval, or null when samples don't cover it. */
        readonly byteMilliseconds: bigint | null;
      });
}[Meter];
