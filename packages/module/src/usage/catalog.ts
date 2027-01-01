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

/** Only a compressed scan count can explain the provider's scanned bytes. */
export const measurements = {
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
  "search.remote": {
    feature: "search",
    label: "Remote search attempts",
    producer: "search",
    visibility: "site",
    aggregation: "total",
    unit: "requests",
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
  "files.stored": {
    feature: "files",
    label: "Managed file storage",
    producer: "inventory",
    visibility: "site",
    aggregation: "gauge",
    unit: "bytes",
  },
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
