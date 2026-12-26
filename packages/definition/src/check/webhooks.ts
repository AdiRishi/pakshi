import type { SiteDefinition } from "../site/site.ts";
import { isOfPakshi } from "./events.ts";

/** The services that the site tells about its events. */
export function checkWebhooks({
  webhooks = {},
  events = {},
}: Pick<SiteDefinition, "webhooks" | "events">) {
  return Object.entries(webhooks).flatMap(([name, { events: heard }]) => [
    ...(/^[a-z][a-z0-9-]*$/u.test(name)
      ? []
      : [`"${name}" can't name a webhook. Use small letters, digits and hyphens.`]),
    ...heard
      .filter((event) => !(event in events) && !isOfPakshi(event))
      .map((event) => `webhooks.${name} names the event "${event}", which this site doesn't have.`),
  ]);
}
