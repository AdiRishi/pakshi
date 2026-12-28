import { dayOf } from "@repo/definition/values";
import { LinkList, Mark, useFormat, type LinkRow, type Tone } from "@repo/ui";
import { Link } from "@tanstack/react-router";

import { useWords } from "../i18n/words.ts";
import { useClock, useSiteLanguageName } from "../shell/site.ts";
import { shared } from "./draft.ts";
import { words } from "./history-words.ts";
import { placeOf, type Version } from "./online.ts";
import type { Which } from "./routes.tsx";
import type { OpenEntry } from "./use-entry.ts";
import { useEditorWords } from "./use-list-words.ts";

/** Gives a function that names one of the texts of an entry. */
export function useNameOf() {
  const text = useWords(words);
  return (one: Which) =>
    typeof one === "number"
      ? text.version(one)
      : { draft: text.draft, planned: text.scheduled, online: text.online }[one];
}

interface HistoryListProps {
  open: OpenEntry;
  versions: readonly Version[];
  /** The language that all of it is about. */
  language: string;
  /** The same as the address has it. */
  asked: string | undefined;
  which: Which;
}

/** The draft, what is planned, and every version, each with where it stands in one language. */
export function HistoryList({ open, versions, language, asked, which }: HistoryListProps) {
  const text = useWords(words);
  const { entry, state, changed } = open;
  const { byCode } = useEditorWords(entry.collection);
  const nameOf = useNameOf();
  const { moment, day } = useFormat();
  const { timeZone } = useClock();
  const languageName = useSiteLanguageName();
  if (!state) return null;

  const isOnline = state.published.some((one) => one.language === language);
  const hasChanged = changed.some((one) => one.language === shared || one.language === language);
  const plan = state.scheduled?.languages.includes(language) ? state.scheduled : undefined;
  const review = state.review?.kind === "asked" ? state.review : undefined;
  const askedOf = (revision: string) =>
    review?.revision === revision ? text.reviewAsked(review.by) : undefined;

  const rowOf = (
    one: Which,
    facts: readonly (string | undefined)[],
    [tone, stands]: readonly [Tone, string],
  ): LinkRow => ({
    id: String(one),
    label: nameOf(one),
    detail: facts.filter((fact) => fact !== undefined).join(", "),
    end: <Mark tone={tone}>{stands}</Mark>,
    link: (
      <Link
        to="/content/$collection/$id/history"
        params={entry}
        search={{ language: asked, version: one }}
        aria-current={one === which ? "true" : undefined}
        activeProps={{}}
        resetScroll={false}
      />
    ),
  });

  function standsOf(version: Version): readonly [Tone, string] {
    const place = placeOf(version, versions, language, isOnline);
    switch (place.kind) {
      case "online":
        return ["good", text.online];
      case "offline":
        return ["neutral", text.wasOnline];
      case "replaced":
        return ["neutral", text.replaced(day(dayOf(place.at, timeZone)))];
      case "elsewhere":
        return ["neutral", text.publishedIn(version.languages.map(languageName))];
      case "draft":
        return ["neutral", text.wasDraft];
    }
  }
  function madeBy({ by, wasPlanned }: Version) {
    if (!wasPlanned) return by ?? byCode;
    return by === null ? text.asPlanned : text.plannedBy(by);
  }
  const draftStands = (): readonly [Tone, string] => {
    if (!isOnline) return ["waiting", text.isNew];
    return hasChanged ? ["waiting", text.isChanged] : ["neutral", text.isSame];
  };

  return (
    <LinkList
      label={text.all}
      rows={[
        rowOf(
          "draft",
          [moment(state.updatedAt), state.updatedBy ?? byCode, askedOf(state.draftRevision)],
          draftStands(),
        ),
        ...(plan
          ? [
              rowOf(
                "planned",
                [plan.by ?? byCode, plan.languages.map(languageName).join(", ")],
                ["waiting", moment(plan.at)],
              ),
            ]
          : []),
        ...versions.map((version) =>
          rowOf(
            version.number,
            [moment(version.at), madeBy(version), askedOf(version.revision)],
            standsOf(version),
          ),
        ),
      ]}
    />
  );
}
