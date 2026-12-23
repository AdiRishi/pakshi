declare namespace Cloudflare {
  interface Env {
    DB: D1Database;
    MEDIA: R2Bucket;
    TRANSFORM: {
      transform(
        input: import("../src/backfill.ts").ReferenceBatch,
      ): Promise<readonly import("../src/backfill.ts").ReferenceLookup[]>;
    };
  }
}
