/** A page of originals in R2 key order. The last page also covers missing trailing keys. */
export interface FilePage {
  readonly revision: number;
  readonly after: string;
  readonly through: string | null;
  readonly files: readonly { id: string; bytes: number }[];
}

export interface StorageSample {
  readonly variants: number;
  readonly backups: number;
  readonly database: number;
}

/** A private Runtime binding. Engine supplies the site and preview identity. */
export interface HostedStorage {
  reserve(
    id: string,
    bytes: number,
  ): Promise<"reserved" | "full" | "conflict" | "unavailable" | "inventory">;
  retain(id: string, bytes: number): Promise<void>;
  release(ids: readonly string[]): Promise<void>;
  revision(): Promise<number>;
  reconcile(page: FilePage): Promise<number | null>;
  observe(sample: StorageSample): Promise<void>;
}
