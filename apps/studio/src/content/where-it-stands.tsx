import { TextLink, useFormat } from "@repo/ui";
import { Link } from "@tanstack/react-router";

import { useSite, useSiteLanguageName } from "../shell/site.ts";
import type { EntryState } from "./draft.ts";
import { useEditorWords } from "./use-list-words.ts";

interface WhereItStandsProps {
  entry: { collection: string; id: string };
  state: EntryState;
  language: string;
}

/** What visitors see of one language, what they will see, and what only the draft says. */
export function WhereItStands({ entry, state, language }: WhereItStandsProps) {
  const text = useEditorWords(entry.collection);
  const { momentInside } = useFormat();
  const { languages } = useSite();
  const languageName = useSiteLanguageName();
  const { published, changed, scheduled } = state;
  const isOnline = published.some((one) => one.language === language);
  const at = scheduled?.languages.includes(language) && momentInside(scheduled.at);
  const says = [
    ...(languages.length < 2
      ? []
      : [isOnline ? text.visitorsSee : text.visitorsDont(languageName(language))]),
    ...(changed.includes(language) ? [text.draftDiffers] : []),
    ...(at ? [(scheduled?.isOld ? text.goesOnlineAsPlanned : text.goesOnlineAt)(at)] : []),
  ];
  return (
    <p className="text-muted-foreground">
      {says.join(" ")}{" "}
      <TextLink
        link={<Link to="/content/$collection/$id/history" params={entry} search={{ language }} />}
      >
        {text.history}
      </TextLink>
    </p>
  );
}
