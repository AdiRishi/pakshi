import {
  Figure,
  Figures,
  LinkList,
  NextStep,
  Notice,
  PageTabs,
  ProgressBar,
  Section,
  toast,
  useFormat,
  type Action,
} from "@repo/ui";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { getRouteApi, Link, useNavigate } from "@tanstack/react-router";
import { Copy } from "lucide-react";

import { usePreviewRoom } from "../components/use-width.ts";
import { useWords } from "../i18n/words.ts";
import { usePageNames } from "../shell/menu.tsx";
import { Page } from "../shell/page.tsx";
import { useSite, useSiteLanguageName } from "../shell/site.ts";
import {
  letters,
  nothingWritten,
  refreshLetters,
  setupQuery,
  subjectOf,
  writtenIn,
} from "./data.ts";
import { LetterMark } from "./list-page.tsx";
import { goneOut, type Letter } from "./pretended.ts";
import { LetterPreview } from "./preview.tsx";
import { words } from "./words.ts";

const route = getRouteApi("/studio/letters/$id");

/** What becomes of a letter that somebody has sent or planned. */
export function SentLetter({ letter }: { letter: Letter }) {
  const { id, texts, state, to } = letter;
  const text = useWords(words);
  const names = usePageNames();
  const { momentInside } = useFormat();
  const { languages } = useSite();
  const languageName = useSiteLanguageName();
  const client = useQueryClient();
  const navigate = useNavigate();
  const hasRoom = usePreviewRoom();
  const { language: asked } = route.useSearch();
  const written = writtenIn(texts, languages);
  const language = written.find((one) => one === asked) ?? written[0] ?? languages[0];
  const whom = to?.name ?? text.everybody;

  const copy: Action = {
    label: text.writeFrom,
    icon: <Copy aria-hidden />,
    onAction: async () => {
      const as = crypto.randomUUID();
      await letters.call("letters.copy", { id, as });
      await navigate({ to: "/letters/$id", params: { id: as } });
      await refreshLetters(client);
    },
  };
  const preview = (
    <LetterPreview
      language={language}
      text={texts[language] ?? nothingWritten}
      isBeside={hasRoom}
    />
  );
  return (
    <Page
      title={subjectOf(texts, languages) ?? text.withoutSubject}
      back={{ label: names.letters, link: <Link to="/letters" /> }}
      state={<LetterMark letter={letter} />}
      facts={
        state.is === "sent"
          ? text.sentBy(state.by, momentInside(state.at), whom.toLowerCase())
          : whom
      }
      actions={[copy]}
      tabs={
        written.length > 1 && (
          <PageTabs
            label={text.languages}
            links={written.map((one) => ({
              label: languageName(one),
              link: (
                <Link
                  to="/letters/$id"
                  params={{ id }}
                  search={{ language: one }}
                  aria-current={one === language ? "page" : undefined}
                  replace
                />
              ),
            }))}
          />
        )
      }
      preview={hasRoom ? preview : null}
    >
      <div className="grid gap-8">
        {state.is === "sent" ? <Outcome state={state} to={to} /> : <OnItsWay letter={letter} />}
        {!hasRoom && preview}
      </div>
    </Page>
  );
}

/** What is still to come of it, and what somebody can do about that. */
function OnItsWay({ letter }: { letter: Letter }) {
  const { id, state, to } = letter;
  const text = useWords(words);
  const client = useQueryClient();
  const { momentInside, number } = useFormat();
  const { data: { service } = {} } = useQuery(setupQuery);
  const whom = to?.name ?? text.everybody;
  const all = to?.people ?? 0;
  const done = goneOut(letter);
  if (state.is === "planned")
    return (
      <NextStep
        title={text.plannedFor(momentInside(state.at))}
        action={{
          label: text.change,
          onAction: async () => {
            await letters.call("letters.take_back", { id });
            toast.success(text.isDraft);
            await refreshLetters(client);
          },
          asks: {
            kind: "stop",
            question: text.changeTitle,
            consequence: text.changeWhy,
            confirm: text.change,
          },
        }}
      >
        {text.plannedWhy(whom, state.by)}
      </NextStep>
    );
  if (state.is === "going")
    return (
      <Notice
        title={text.goingOut(number(done), number(all))}
        actions={[
          {
            label: text.stop,
            onAction: async () => {
              await letters.call("letters.stop", { id });
              toast.success(text.isStopped);
              await refreshLetters(client);
            },
            asks: {
              kind: "stop",
              question: text.stopTitle,
              consequence: text.stopWhy,
              confirm: text.stopConfirm,
            },
          },
        ]}
      >
        {text.goingWhy}
        <ProgressBar label={text.goingOut(number(done), number(all))} done={done} of={all} />
      </Notice>
    );
  if (state.is !== "stopped") return null;
  const others = text.people(all - done, number(all - done));
  return (
    <NextStep
      title={text.stoppedAfter(number(done), number(all))}
      action={{
        label: text.goOn,
        onAction: async () => {
          await letters.call("letters.go_on", { id });
          toast.success(text.isGoing);
          await refreshLetters(client);
        },
        asks: {
          kind: "send",
          question: text.goOnTitle(others),
          consequence: text.goOnWhy,
          confirm: text.sendNow(others),
        },
      }}
    >
      {text.stoppedWhy[state.why](service?.title ?? "")}
    </NextStep>
  );
}

interface OutcomeProps {
  state: Extract<Letter["state"], { is: "sent" }>;
  to: Letter["to"];
}

function Outcome({ state, to }: OutcomeProps) {
  const text = useWords(words);
  const { number } = useFormat();
  const all = to?.people ?? 0;
  const { arrived, notArrived, left, spam } = state;
  const waiting = all - arrived - notArrived.length;
  return (
    <>
      <Figures>
        <Figure label={text.arrived} value={number(arrived)}>
          <p className="text-muted-foreground">
            {waiting > 0 ? text.onItsWay(number(waiting)) : text.of(number(all))}
          </p>
        </Figure>
        <Figure label={text.missed} value={number(notArrived.length)} />
        <Figure label={text.left} value={number(left)} />
        <Figure label={text.spam} value={number(spam)} />
      </Figures>
      {notArrived.length > 0 && (
        <Section title={text.didntArrive}>
          <LinkList
            label={text.didntArrive}
            rows={notArrived.map(({ person, name, email, why }) => ({
              id: person,
              label: name || email,
              detail: text.why[why],
              link: <Link to="/people/$id" params={{ id: person }} />,
            }))}
          />
        </Section>
      )}
      <p className="text-muted-foreground max-w-prose text-pretty">
        {text.noOpens} {text.noOpensWhy}
      </p>
    </>
  );
}
