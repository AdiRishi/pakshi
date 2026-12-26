import type { PressedBy } from "../site/permissions.ts";
import type { Said } from "../texts/said.ts";

/**
 * How values cross between the site and the Runtime. Both sides speak JSON, and what JSON can't say
 * is an object with one key that starts with `$`.
 */
export type Json =
  | null
  | boolean
  | number
  | string
  | readonly Json[]
  | { readonly [key: string]: Json };

export type WireDate = { readonly $date: string };
/** Smallest units of the currency, such as pence, and its code. */
export type WireMoney = { readonly $money: readonly [minor: number, currency: string] };
export type WireText = { readonly $text: RichText };
/** In the place of an amount, for a member of staff who may not see it. */
export type HiddenMoney = { readonly $money: null };
/** Stands for a file that travels beside the JSON, by its place in the request. */
export type WireFile = { readonly $file: number };

export const wireDate = (date: Date): WireDate => ({ $date: date.toISOString() });
export const wireMoney = (minor: number, currency: string): WireMoney => ({
  $money: [minor, currency],
});

/** Takes every amount out of an answer, at any depth. */
export function withoutAmounts(value: Json): Json {
  if (Array.isArray(value)) return value.map(withoutAmounts);
  if (!(value instanceof Object)) return value;
  if ("$money" in value) return { $money: null } satisfies HiddenMoney;
  return Object.fromEntries(
    Object.entries(value).map(([key, inside]) => [key, withoutAmounts(inside)]),
  );
}

export interface StoredImage {
  readonly id: string;
  readonly url: string;
  readonly alt: string;
  readonly width: number;
  readonly height: number;
  /** The point to keep in view when the picture is cut, from 0 to 1, from the left and the top. */
  readonly focus: { readonly x: number; readonly y: number };
}
export interface StoredFile {
  readonly id: string;
  readonly url: string;
  readonly name: string;
  readonly type: string;
  readonly bytes: number;
}
export interface PrivateLink {
  readonly token: string;
  readonly url: string;
}
/** Formatted text as TipTap's JSON. The blocks between its paragraphs hold wire values. */
export type RichText = {
  readonly document: Json;
  readonly plain: string;
};
export interface Transcript {
  /** The subtitle file. */
  readonly id: string;
  readonly lines: readonly {
    readonly at: number;
    readonly end: number;
    readonly text: string;
  }[];
  readonly plain: string;
  readonly url: string;
}

/** An address on the site, such as "/courses/one". The site puts its own domain in front. */
export type WirePath = { readonly $path: string };

/** Values that arrive as objects with methods or types of their own on the site. */
export type WireValue =
  | WireDate
  | WireMoney
  | WireFile
  | WirePath
  | { readonly $image: StoredImage }
  | { readonly $stored: StoredFile }
  | { readonly $link: PrivateLink }
  | WireText
  | { readonly $transcript: Transcript }
  /** What the site's code keeps in a `field.json`, where a `$` means nothing. */
  | { readonly $json: Json };

/**
 * What the site sends to the Runtime, as `POST https://runtime/call`. With files, it is the part
 * `call` of a multipart form, and each `{ $file: n }` is the part named n.
 */
export interface CallMessage {
  /** Such as "data.list". */
  readonly call: string;
  readonly input: Json;
  /** `null` in a job, an event or anything else without a visitor. */
  readonly visitor: {
    readonly session: string | null;
    readonly guest: string | null;
    readonly preview: string | null;
    readonly address: string | null;
  } | null;
  /** The extension that asks, by its id, or `null` for the site itself. */
  readonly extension: string | null;
  /** The `run` of the handler that asks, or `null` for a visitor. */
  readonly run: string | null;
  /** The `pressedBy` of the handler that asks, or `null` for a visitor. */
  readonly pressedBy: PressedBy | null;
  /** The visitor with `site`, and the business with `site.system`. */
  readonly actor: "visitor" | "business";
}

export interface WireRefusal {
  readonly _tag: "Refusal";
  readonly code: string;
  readonly message: string;
  /** For people, in the language of whoever reads it. Without it, `message` is for everybody. */
  readonly says?: Said;
  readonly fix?: string;
  readonly collection?: string;
  /** The `name` of the rule in `capacity` that is full. */
  readonly rule?: string;
  readonly fields?: readonly string[];
  /** What is wrong with each field, for whoever filled it in. */
  readonly problems?: readonly {
    readonly field: string;
    /** The same field, or a place inside it, such as "sections.2.title". */
    readonly path: string;
    /** What people call that place. */
    readonly label: string;
    readonly message: string;
    /** The same for people, before it is in any language. */
    readonly says?: Said;
  }[];
}

export type CallAnswer =
  | { readonly ok: Json }
  | { readonly refused: WireRefusal }
  | { readonly failed: string };

/** What the Runtime sends to the site, as `POST /pakshi/handle` through a binding that says who asks. */
export interface HandleMessage {
  /** From `handlerName`. */
  readonly handler: string;
  readonly input: Json;
  /** Names one event or job, and stays the same when it runs again. `null` for anything else. */
  readonly run: string | null;
  /**
   * What the member of staff may do whose click this comes from. It comes back with everything that
   * the handler asks for, also from a workflow that it starts. `null` if nobody clicked.
   */
  readonly pressedBy: PressedBy | null;
}
export type HandleAnswer = { readonly ok: Json } | { readonly failed: string };

/** What Pakshi Cloud sends to a project's Runtime, as `POST /job`. Its projects share one queue. */
export interface JobDelivery {
  /** As the Runtime gave it to the queue. */
  readonly job: Json;
  readonly attempts: number;
  /** The queue has given up and won't bring it again. */
  readonly dead: boolean;
}
/** The seconds after which the queue has to bring the job again, or `null` once it is done. */
export interface JobOutcome {
  readonly again: number | null;
}

export type HandlerKind = "event" | "job" | "action" | "report" | "workflow" | "provider";

/**
 * The name of a collection or a handler in a definition. That of an extension has its ID in front, as
 * in "pakshi-seats/tickets".
 */
export const nameWithOwner = (name: string, extension: string | null = null) =>
  extension === null ? name : `${extension}/${name}`;

/** The way back. An extension's own handlers hear about its collections, and the site's don't. */
export function ownerOf(full: string) {
  const [first = "", second] = full.split("/");
  return second === undefined
    ? { extension: null, name: first }
    : { extension: first, name: second };
}

/** What the Runtime calls a handler when it asks for it, such as `event:payment.paid`. */
export const handlerName = (kind: HandlerKind, name: string, extension: string | null = null) =>
  `${kind}:${nameWithOwner(name, extension)}`;
