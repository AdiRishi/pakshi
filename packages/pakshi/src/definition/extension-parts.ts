import type { Collections, Fields } from "@repo/module/site";

import type { clientOf } from "../client.ts";
import type { Extension } from "./site-definition.ts";

/** What `defineExtension` was given, for the site that uses the extension. */
export interface ExtensionParts<Own = never, Methods = unknown> {
  /** Permanent. Its data and its handlers belong to this name. */
  readonly id: string;
  readonly data: Collections;
  readonly needs: readonly string[];
  readonly events: { readonly [event: string]: Fields };
  readonly setup: (own: Own) => Methods;
}

/** Turns the parts into what a site can put in `extensions`. */
export const extensionFrom = <Own, Methods, Events, Needs extends string>(
  parts: ExtensionParts<Own, Methods> & { readonly needs: readonly Needs[] },
): Extension<Methods, Events, Needs> => parts;

export const partsOf = (extension: Extension<unknown, unknown>) =>
  // SAFETY: Only `extensionFrom` makes one.
  extension as ExtensionParts<ReturnType<typeof clientOf>>;

/** An event of the site and one of an extension can't have the same name, so no first word is of both. */
export function checkEventNames(events: readonly string[], keys: readonly string[]) {
  for (const name of events) {
    const key = keys.find((one) => name.startsWith(`${one}.`));
    if (key !== undefined)
      throw new Error(
        `Events that start with "${key}." come from the extension "${key}". Choose another first word than in "${name}".`,
      );
  }
}

export function checkExtensions(extensions: readonly ExtensionParts[]) {
  const ids = extensions.map(({ id }) => id);
  const twice = ids.find((id, place) => ids.indexOf(id) !== place);
  if (twice !== undefined)
    throw new Error(`The extension "${twice}" is there twice. A site can have it once.`);
  // The products of a shop have this name in front.
  if (ids.includes("shop")) throw new Error('"shop" can\'t be the id of an extension.');
  const wrong = ids.find((id) => !/^[a-z0-9][a-z0-9-]*$/u.test(id));
  if (wrong !== undefined)
    throw new Error(
      `"${wrong}" can't be the id of an extension. Use small letters, digits and hyphens.`,
    );
}
