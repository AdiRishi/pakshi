import type { Places, Reader, Said, TextFile, Texts, Value } from "@repo/definition/texts";
import type { EmailPart } from "@repo/definition/wire";
import * as Effect from "effect/Effect";

import type { Call } from "../calls/call.ts";

/** Where staff can put words of their own into an email to visitors. */
export const emailPlaces = ["subject", "heading", "opening", "note", "button"] as const;
export type EmailPlace = (typeof emailPlaces)[number];

/** One email about one thing that happened, before anybody's own words are in it. */
export interface EmailContent<Values = { readonly [name: string]: Value }> {
  /** For the sentences in the places. */
  readonly values: Values;
  /** Where the button leads. Without it, the email has none. */
  readonly url?: string | undefined;
  /** What the site's code says for this reader alone, in place of whatever stands there else. */
  readonly instead?: { readonly [Place in EmailPlace]?: string | undefined };
  /**
   * What stands below. Everything that the reader must have belongs here and not into a sentence,
   * because staff can change those.
   */
  readonly parts: readonly EmailPart[];
}

interface About {
  /** Permanent, because what staff changed is saved under it. Such as "shop.sent". */
  readonly id: `${string}.${string}`;
  /** Those to staff look like Pakshi and not like the site, and nobody changes them. */
  readonly to: "visitors" | "staff";
  /** What staff call it, such as "The order is on its way". */
  readonly title: Said;
  /** When it goes out, as a sentence such as "When somebody marks an order as sent." */
  readonly when: Said;
  readonly canChange: readonly EmailPlace[];
}

/** An email that a module sends, for whoever shows or changes all of them. */
export interface ShownEmail<Services = never> extends About {
  /** The whole name of the text in each place. */
  readonly texts: { readonly [Place in EmailPlace]?: string };
  /** What staff call the values that a sentence can have. */
  readonly labels: { readonly [name: string]: Said };
  readonly exampleLabel?: Said;
  readonly examples?: readonly { readonly id: string; readonly label: Said }[];
  /** The latest example checks the caller's permission before reading real facts. */
  readonly hasReal?: Effect.Effect<boolean, never, Services | Call>;
  readonly example: (
    reader: Reader,
    id?: string,
  ) => Effect.Effect<
    { readonly content: EmailContent; readonly isReal: boolean },
    never,
    Services | Call
  >;
}

/** The same for the module that sends it, when `Facts` have happened. */
export interface EmailKind<Facts, Services = never> extends ShownEmail<Services> {
  readonly write: (facts: Facts, reader: Reader) => EmailContent;
}

type KeyOf<English> = keyof English & string;
interface PlacesOf<English> {
  readonly subject: KeyOf<English>;
  readonly heading: KeyOf<English>;
  readonly opening: KeyOf<English>;
  readonly button?: KeyOf<English>;
}
type ValuesOf<English, Used> = Places<English[Used[keyof Used] & keyof English]>;

/**
 * Describes one email: the text in each place, what staff call its values, and what stands below. It
 * doesn't compile while one of its sentences has a value that `write` doesn't give.
 */
export const defineEmail = <
  English extends TextFile,
  const Used extends PlacesOf<English>,
  Facts,
  Services = never,
>({
  id,
  to = "visitors",
  title,
  when,
  says,
  texts,
  isAboutSafety = false,
  labels,
  write,
  example,
  exampleLabel,
  examples,
  real,
}: Partial<Pick<About, "to">> &
  Omit<About, "to" | "canChange"> & {
    /**
     * It has a code, or warns somebody that their account has changed. Nobody can give it other words,
     * because those could hide what happened, or ask for the code.
     */
    readonly isAboutSafety?: boolean;
    readonly says: Texts<English>;
    readonly texts: Used;
    readonly labels: { readonly [Name in ValuesOf<English, Used>]: Said };
    readonly write: (
      facts: Facts,
      reader: Reader,
    ) => EmailContent<{ readonly [Name in ValuesOf<English, Used>]: Value }>;
    /** Plausible facts, for somebody who only wants to see how it looks. */
    readonly example: Effect.Effect<Facts, never, Services>;
    readonly exampleLabel?: Said;
    /** Named alternatives to the default example. */
    readonly examples?: readonly {
      readonly id: string;
      readonly label: Said;
      readonly facts: Effect.Effect<NoInfer<Facts>, never, Services>;
    }[];
    /** What really happened last. It has to check itself that whoever looks may see it. */
    readonly real?: Effect.Effect<Facts | undefined, never, Services | Call>;
  }): EmailKind<Facts, Services> => ({
  id,
  to,
  title,
  when,
  // Only a note has no sentence of Pakshi in its place.
  canChange:
    to === "staff" || isAboutSafety
      ? []
      : emailPlaces.filter((place) => place === "note" || place in texts),
  texts: Object.fromEntries(
    Object.entries(texts).map(([place, key]) => [place, `${says.id}.${key}`]),
  ),
  labels,
  write,
  ...(exampleLabel && { exampleLabel }),
  ...(examples && { examples }),
  ...(real && { hasReal: Effect.map(real, (facts) => facts !== undefined) }),
  example: Effect.fnUntraced(function* (reader, id) {
    const facts = real && id === "latest" ? yield* real : undefined;
    const sample = examples?.find((choice) => choice.id === id)?.facts ?? example;
    return {
      content: write(facts ?? (yield* sample), reader),
      isReal: facts !== undefined,
    };
  }),
});
