import type { Action } from "@repo/ui";
import { Link } from "@tanstack/react-router";
import { ScrollText } from "lucide-react";

import { useWords } from "../i18n/words.ts";
import { useCan } from "../shell/me.ts";
import type { LoggedThing } from "./address.ts";
import { words } from "./words.ts";

/** Leads from the page of something to what happened to it, for whoever may see that. */
export function useHistoryOf(thing: LoggedThing): readonly Action[] {
  const text = useWords(words);
  const can = useCan();
  return can("activity.read")
    ? [
        {
          label: text.history,
          icon: <ScrollText aria-hidden />,
          link: <Link to="/settings/activity" search={{ thing }} />,
        },
      ]
    : [];
}
