import { Accounts } from "@repo/accounts";
import { languageInAddress } from "@repo/definition/texts";
import { Call } from "@repo/module/runtime";
import * as Effect from "effect/Effect";

import type { Payment } from "../books/rows.ts";
import type { KnownBuyer } from "./buyer.ts";
import { personOf } from "./people.ts";
import type { Spoken } from "./terms.ts";

interface Sold {
  /** What code or staff said. */
  readonly said: string | null | undefined;
  /** The same payment as it was until now. */
  readonly known: Payment | null;
  readonly buyer: KnownBuyer;
  readonly accountId: string | null;
  /** The page that somebody pressed a button on. */
  readonly cameFrom: string;
}

/**
 * What the buyer reads. Whoever presses a button on a page has just said it by that, but only if the
 * buyer is the one on it. If nobody knows it, the browser that opens the page for paying says it.
 */
export const languageOfBuyer = Effect.fnUntraced(function* (sold: Sold) {
  const { visitor, release } = yield* Call;
  const { languages } = release.definition;
  /** An account and a payment can have one that the site had before. */
  const ofSite = (tag: string | null | undefined) => languages.find((one) => one === tag);
  const { said, known, buyer, accountId, cameFrom } = sold;
  const { email } = buyer;
  const isWritten = visitor === null && email !== null;
  const account = accountId ?? (isWritten ? yield* (yield* Accounts).findByEmail(email) : null);
  const person = account === null ? null : yield* personOf(account);
  const page = visitor === null ? null : URL.parse(cameFrom, "https://site.example");
  const language =
    ofSite(said) ??
    (page ? languageInAddress(page, languages) : undefined) ??
    ofSite(known?.followsBrowser ? null : known?.language) ??
    ofSite(person?.language);
  return {
    language: language ?? languages[0],
    followsBrowser: language === undefined,
  } satisfies Spoken;
});
