import type { D1PreparedStatement } from "@cloudflare/workers-types";
import type { Message, Notification } from "@repo/delivery";
import type * as Effect from "effect/Effect";

export type { DeliveryProvider as EmailProvider, Message, Notification } from "@repo/delivery";

export interface Email {
  /**
   * Place this immediately after the guarded INSERT in the same D1 batch.
   * SQLite's changes() checks whether that statement inserted a row.
   */
  enqueue(message: Omit<Message, "deliveryId">): D1PreparedStatement;
  status(receipt: string): Effect.Effect<Notification | null>;
  statuses(receipts: readonly string[]): Effect.Effect<ReadonlyMap<string, Notification>>;
}
