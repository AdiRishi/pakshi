import type { Collections } from "../data/collections.ts";
import type { Fields } from "../data/fields.ts";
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
  extension as Extension<unknown, unknown> & ExtensionParts;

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
