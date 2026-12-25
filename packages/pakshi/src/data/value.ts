import type { Json } from "@repo/definition";

import type { Payment, Subscription } from "../features/payments.ts";
import type { Money } from "./money.ts";
import type { StoredRichText } from "./rich-text.ts";
import type { FileValue, ImageValue, PrivateLink, TranscriptValue } from "./values.ts";

/** Anything that a field, a filter or an answer can hold on the site's side. */
export type Value =
  | undefined
  | null
  | boolean
  | number
  | string
  | Date
  | File
  | Money
  | ImageValue
  | FileValue
  | PrivateLink
  | TranscriptValue
  | StoredRichText
  | Payment
  | Subscription
  | readonly Value[]
  | ValueObject;

export interface ValueObject {
  readonly [name: string]: Value;
}

export interface JsonObject {
  readonly [name: string]: Json;
}
