import type { OwnEvent } from "@repo/data/contract";
import type { Fields, ValueObject } from "@repo/module/site";

import { encodeInput } from "../data/encode.ts";
import { fieldDefinitions } from "../definition/collection-definitions.ts";

export interface EventOptions {
  readonly once?: string;
}
/** Describes one of the events that a site or an extension sends itself, for the Runtime. */
export type DescribeEvent = (
  event: string,
  values: ValueObject,
  options?: EventOptions,
) => OwnEvent;

export const eventsOf =
  (
    events: { readonly [event: string]: Fields },
    extension: { key: string; id: string } | null,
  ): DescribeEvent =>
  (event, values, { once } = {}) => ({
    event: extension ? `${extension.key}.${event}` : event,
    values: encodeInput(event, fieldDefinitions(events[event] ?? {}, extension?.id), values),
    once: once ?? null,
  });
