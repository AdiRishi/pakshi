import {
  DataTable,
  Loaded,
  Mark,
  openView,
  Page,
  TextLink,
  useFormat,
  type Action,
  type Column,
  type SavedView,
  type Tone,
} from "@repo/ui";
import { useQuery } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { PenLine, Settings2 } from "lucide-react";
import { useState } from "react";

import { useWords } from "../i18n/words.ts";
import { useCan } from "../shell/me.ts";
import { usePageNames } from "../shell/menu.tsx";
import { useSite } from "../shell/site.ts";
import { lettersQuery, readersQuery, subjectOf } from "./data.ts";
import { NotReady } from "./not-ready.tsx";
import { goneOut, type Letter } from "./pretended.ts";
import { words } from "./words.ts";

/** Every letter, and how many people get them. */
export function LettersPage() {
  const text = useWords(words);
  const names = usePageNames();
  const can = useCan();
  const query = useQuery(lettersQuery);
  const { moment, momentInside, number } = useFormat();
  const { languages } = useSite();
  const [id] = useState(() => crypto.randomUUID());
  const all: SavedView = { id: "all", name: names.letters, view: {} };

  const add: Action = {
    label: text.add,
    icon: <PenLine aria-hidden />,
    link: <Link to="/letters/$id" params={{ id }} search={{ new: true }} />,
  };
  const columns: readonly Column<Letter>[] = [
    {
      name: "state",
      label: text.state,
      onPhone: "beside",
      cell: (letter) => <LetterMark letter={letter} />,
    },
    {
      name: "to",
      label: text.to,
      onPhone: "hidden",
      cell: ({ to }) => to && (to.name ?? text.everybody),
    },
    {
      name: "went",
      label: text.went,
      isNumber: true,
      onPhone: "hidden",
      cell: (letter) => {
        if (letter.state.is === "sent") return number(letter.to?.people ?? 0);
        const done = goneOut(letter);
        return done > 0 && number(done);
      },
    },
    {
      name: "missed",
      label: text.missed,
      isNumber: true,
      onPhone: "hidden",
      cell: ({ state }) => state.is === "sent" && number(state.notArrived.length),
    },
    {
      name: "left",
      label: text.left,
      isNumber: true,
      onPhone: "hidden",
      cell: ({ state }) => state.is === "sent" && number(state.left),
    },
    {
      name: "when",
      label: text.when,
      onPhone: "below",
      cell: ({ state, changedAt }) =>
        state.is === "sent" || state.is === "planned"
          ? moment(state.at)
          : text.begun(momentInside(changedAt)),
    },
  ];
  return (
    <Page
      title={names.letters}
      facts={<HowMany />}
      mainAction={add}
      actions={
        can("settings.edit")
          ? [
              {
                label: text.settings,
                icon: <Settings2 aria-hidden />,
                link: <Link to="/settings/letters" />,
              },
            ]
          : []
      }
    >
      <NotReady />
      <Loaded from={query}>
        {(rows) => (
          <DataTable
            label={names.letters}
            rows={rows}
            title={{
              name: "subject",
              label: text.subject,
              textOf: ({ texts }) => subjectOf(texts, languages) ?? text.withoutSubject,
              linkTo: (row) => <Link to="/letters/$id" params={{ id: row.id }} />,
            }}
            columns={columns}
            view={openView(all)}
            onView={() => {}}
            views={[all]}
            empty={{ title: text.none, text: text.noneWhy, action: add }}
          />
        )}
      </Loaded>
    </Page>
  );
}

function HowMany() {
  const text = useWords(words);
  const { number } = useFormat();
  const { data } = useQuery(readersQuery);
  if (!data) return null;
  const { languages, lastMonth } = data;
  const count = Object.values(languages).reduce((sum, people) => sum + people, 0);
  return (
    <span className="flex flex-wrap gap-x-1.5">
      <TextLink link={<Link to="/people" />}>{text.getThem(count, number(count))}</TextLink>
      <span>{text.lastMonth(number(lastMonth.joined), number(lastMonth.left))}</span>
    </span>
  );
}

const tones: Record<Letter["state"]["is"], Tone> = {
  draft: "neutral",
  planned: "waiting",
  going: "waiting",
  stopped: "bad",
  sent: "good",
};

export function LetterMark({ letter: { state } }: { letter: Letter }) {
  const text = useWords(words);
  return <Mark tone={tones[state.is]}>{text.states[state.is]}</Mark>;
}
