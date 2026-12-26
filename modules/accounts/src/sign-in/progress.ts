import { readVisitorCookie } from "@repo/definition/wire";
import type { NewCookie } from "@repo/pages";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";

import { readEscaped } from "../sessions/sessions.ts";
import type { OfBrowser } from "./browser.ts";
import { codeMinutes } from "./digits.ts";

/**
 * How far a browser is on the site's own sign-in page. A phone often loads that page again while
 * somebody reads their email, and then it goes on where they were.
 */
const Progress = Schema.Union([
  /** `isNew` until the page has said it once. */
  Schema.Struct({
    sentTo: Schema.String,
    isNew: Schema.Boolean,
    /** Why not everybody gets a code at the moment, in the words for the page. */
    notForAll: Schema.optionalKey(Schema.String),
  }),
  /** Why somebody is back at the beginning, for the page to say once. */
  Schema.Struct({ problem: Schema.String }),
  /** They went to Google from there, and come back to it if that doesn't work. */
  Schema.Struct({ isAtGoogle: Schema.Literal(true) }),
]);
type Progress = typeof Progress.Type;

const readJson = Schema.decodeUnknownOption(Schema.fromJsonString(Progress));

export const readProgress = (cookie: string | null) =>
  cookie === null ? null : Option.getOrNull(readJson(readEscaped(cookie)));

export const progressOf = ({ headers, url }: OfBrowser) =>
  readProgress(readVisitorCookie(headers, "signing-in", url));

/** The cookie lasts as long as a code. */
export const remember = (progress: Progress): NewCookie => ({
  kept: "signing-in",
  value: encodeURIComponent(JSON.stringify(progress)),
  seconds: codeMinutes * 60,
});
export const forget: NewCookie = { kept: "signing-in", value: null, seconds: 0 };

/**
 * An address as the next one at the same computer may read it. The person themselves still sees which
 * of theirs it is.
 */
export const shortened = (email: string) =>
  `${email.slice(0, 1)}…${email.slice(email.lastIndexOf("@"))}`;
