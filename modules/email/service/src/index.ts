import type { D1PreparedStatement } from "@cloudflare/workers-types";
import type * as Effect from "effect/Effect";

export interface Message {
  readonly deliveryId: string;
  readonly receipt: string;
  readonly form: string;
  readonly destination: string;
}

export interface EmailProvider {
  send(message: Message): Effect.Effect<void, string>;
}

export interface Notification {
  readonly status: "pending" | "failed" | "sent";
  readonly attempts: number;
  readonly error: string | null;
}

export interface Email {
  /**
   * Place this immediately after the guarded INSERT in the same D1 batch.
   * SQLite's changes() checks whether that statement inserted a row.
   */
  enqueue(message: Omit<Message, "deliveryId">): D1PreparedStatement;
  status(receipt: string): Effect.Effect<Notification | null>;
  statuses(receipts: readonly string[]): Effect.Effect<ReadonlyMap<string, Notification>>;
}
