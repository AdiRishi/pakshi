import { Bucket } from "@repo/module/runtime";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

/** Nobody can read or write files at the moment. It is mostly over in a few minutes. */
export class BucketDown extends Schema.TaggedError<BucketDown, { readonly brand: unique symbol }>(
  "@repo/invoices/BucketDown",
)("BucketDown", { cause: Schema.Defect() }) {
  override get message() {
    return "The bucket with the copies of the invoices doesn't answer.";
  }
}

/** Asks the bucket for something. Whoever calls it says what happens while the bucket is down. */
export const inBucket = <Answer>(ask: (bucket: Bucket["Service"]) => Promise<Answer>) =>
  Effect.flatMap(Bucket, (bucket) =>
    Effect.tryPromise({ try: () => ask(bucket), catch: (cause) => new BucketDown({ cause }) }),
  );
