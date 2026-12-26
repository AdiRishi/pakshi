import { english, french, UiProvider } from "@repo/ui";
import type { ReactNode } from "react";

import { SaysNo } from "../use-do";
import { words } from "./words";

/** Everything speaks the reader's language, on the clock of their computer. */
export function Provider({
  language,
  children,
}: {
  readonly language: "en" | "fr";
  readonly children: ReactNode;
}) {
  // Which kind of English or French decides how a day is written.
  const own = navigator.languages.find((one) => one.toLowerCase().startsWith(language));
  return (
    <UiProvider
      language={own ?? (language === "en" ? "en-GB" : "fr")}
      timeZone={Intl.DateTimeFormat().resolvedOptions().timeZone}
      texts={language === "fr" ? french : english}
      explain={(error) => (error instanceof SaysNo ? error.message : words[language].failed)}
      loadPlaceForm={() => Promise.reject(new Error("No page here asks for an address."))}
    >
      {children}
    </UiProvider>
  );
}
