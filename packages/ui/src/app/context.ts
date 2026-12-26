import type { PlaceForm } from "@repo/addresses";
import { createContext, use } from "react";

import type { UiTexts } from "../texts/en.ts";

export interface UiSettings {
  /** The language of the reader, which also writes dates and amounts, such as "en-GB". */
  readonly language: string;
  /** The clock that every time is shown on, such as "Asia/Kolkata". */
  readonly timeZone: string;
  /** The words that the components say themselves. */
  readonly texts: UiTexts;
  /** Says to the reader what went wrong. */
  readonly explain: (error: Error) => string;
  /** Asks what an address needs in a country, such as "MU", in the language of the reader. */
  readonly loadPlaceForm: (country: string) => Promise<PlaceForm>;
}

export const UiContext = createContext<UiSettings | null>(null);

export function useUi() {
  const settings = use(UiContext);
  if (!settings) throw new Error("Put UiProvider around everything that uses @repo/ui.");
  return settings;
}
