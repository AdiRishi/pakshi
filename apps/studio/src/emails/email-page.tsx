import {
  Form,
  Loaded,
  LongTextField,
  Mark,
  Notice,
  PageTabs,
  Segments,
  TextField,
  TextLink,
  useUi,
} from "@repo/ui";
import { useQuery } from "@tanstack/react-query";
import { getRouteApi, Link } from "@tanstack/react-router";
import clsx from "clsx";
import { History, LockKeyhole, Undo2 } from "lucide-react";
import { Fragment, useState, type ReactNode } from "react";

import { useWords } from "../i18n/words.ts";
import { usePageNames } from "../shell/menu.tsx";
import { Page } from "../shell/page.tsx";
import { useSite, useSiteLanguageName } from "../shell/site.ts";
import { emailQuery, useFormReplies, type OpenedEmail } from "./data.ts";
import { EmailPreview } from "./preview.tsx";
import {
  hasPlainAddress,
  inEveryPlace,
  pakshisSentences,
  shownValue,
  spotOf,
  withDistinctLabels,
  type Place,
} from "./sentences.ts";
import { useWording } from "./use-wording.ts";
import { words } from "./words.ts";

const route = getRouteApi("/studio/emails/$id");

export function EmailPage() {
  const { id } = route.useParams();
  const { language } = route.useSearch();
  const query = useQuery({ ...emailQuery(id), select: withDistinctLabels });
  return (
    <Loaded from={query}>
      {(email) => {
        const shown =
          email.languages.find((one) => one.language === language) ?? email.languages[0];
        return shown && <EmailEditor key={id} email={email} shown={shown} />;
      }}
    </Loaded>
  );
}

interface EmailEditorProps {
  email: OpenedEmail;
  /** The language that somebody looks at. The others are kept while they do. */
  shown: OpenedEmail["languages"][number];
}

/** In the order in which the reader sees them. */
const order = ["subject", "heading", "opening", "note", "button"] as const;

function EmailEditor({ email, shown }: EmailEditorProps) {
  const text = useWords(words);
  const { emails } = usePageNames();
  const { language: ofStudio } = useUi();
  const languageName = useSiteLanguageName();
  const site = useSite();
  const navigate = route.useNavigate();
  const [side, setSide] = useState<"edit" | "preview">("edit");
  const { id, title, when, places, values, languages } = email;
  const { language, outdated } = shown;
  const isFixed = places.length === 0;
  const isSite = id.startsWith("site.");
  const names = (all: readonly string[]) => new Intl.ListFormat(ofStudio).format(all);

  const { form, changed } = useWording(email, async (tag) => {
    // Its fields have to be there before the first mistake gets the focus.
    setSide("edit");
    if (tag !== language) await navigate({ search: { language: tag }, ignoreBlocker: true });
  });
  const sentences = inEveryPlace((place) => form.values[spotOf(language, place)] ?? "");
  const pakshis = pakshisSentences(shown, values);
  const pieces = values.map(({ label }) => ({ label, text: shownValue(label, language) }));
  const isPakshis = places.every((place) => sentences[place] === pakshis[place]);
  const home = new URL(site.address).origin;
  const fallsBack = site.languages.filter((tag) => !languages.some((one) => one.language === tag));

  const fieldOf = (place: Place) => {
    const props = {
      label: text.places[place],
      lang: language,
      ...form.field(spotOf(language, place)),
    };
    const isPlain = hasPlainAddress(sentences[place], home);
    switch (place) {
      case "opening":
        return (
          <LongTextField
            {...props}
            hint={isPlain ? text.plainAddress : undefined}
            pieces={pieces}
          />
        );
      case "note":
        return (
          <LongTextField
            {...props}
            hint={isPlain ? text.plainAddress : text.noteHint}
            rows={2}
            pieces={pieces}
          />
        );
      case "button":
        return <TextField {...props} hint={text.buttonHint} />;
      default:
        return <TextField {...props} pieces={pieces} />;
    }
  };

  return (
    <Page
      title={title}
      facts={
        <>
          {when} <UsedBy id={id} />
        </>
      }
      state={
        isFixed ? (
          <Mark>{text.wordings.fixed}</Mark>
        ) : changed.length ? (
          <Mark tone="waiting">{text.notPublished}</Mark>
        ) : isPakshis ? (
          <Mark>{text.wordings.original}</Mark>
        ) : (
          <Mark tone="good">{text.ownWords}</Mark>
        )
      }
      back={{ label: emails, link: <Link to="/emails" /> }}
      saving={{
        submit: text.publish,
        done: text.published,
        needsPerson: {
          kind: "publish",
          consequence: text.publishWhy(names(changed.map(languageName))),
        },
      }}
      actions={[
        ...(isPakshis
          ? []
          : [
              {
                label: text.reset,
                icon: <Undo2 aria-hidden />,
                onAction: () => {
                  for (const place of places) form.change(spotOf(language, place), pakshis[place]);
                },
              },
            ]),
        {
          label: text.history,
          icon: <History aria-hidden />,
          link: <Link to="/emails/history" search={{ filters: { email: { choices: [id] } } }} />,
        },
      ]}
      tabs={
        languages.length > 1 && (
          <PageTabs
            label={text.languages}
            links={languages.map((one) => ({
              label: languageName(one.language),
              link: (
                <Link
                  to="/emails/$id"
                  params={{ id }}
                  search={{ language: one.language }}
                  aria-current={one === shown ? "page" : undefined}
                  // What somebody wrote in one language waits while they write in another.
                  ignoreBlocker
                  replace
                />
              ),
            }))}
          />
        )
      }
    >
      {fallsBack.length > 0 && (
        <Notice tone="waiting">
          {text.fallsBack(names(fallsBack.map(languageName)), languageName(site.languages[0]))}
        </Notice>
      )}
      {!isFixed && (
        <div className="bg-canvas sticky top-(--frame-top) z-10 -my-2 grid py-2 xl:hidden">
          <Segments
            label={text.sides}
            choices={[
              { value: "edit", label: text.edit },
              { value: "preview", label: text.preview },
            ]}
            value={side}
            onChange={setSide}
          />
        </div>
      )}
      <div className="grid grid-cols-[minmax(0,1fr)] items-start gap-4 xl:grid-cols-[minmax(0,26rem)_minmax(0,1fr)]">
        <div className={clsx("grid gap-4", !isFixed && side === "preview" && "max-xl:hidden")}>
          {isFixed ? (
            <Notice title={text.fixed}>
              {isSite
                ? text.siteFixed
                : values.some(({ name }) => name === "code")
                  ? text.fixedWhy
                  : text.safety}
            </Notice>
          ) : (
            <Form key={language} form={form}>
              {outdated.length > 0 && (
                <Notice tone="waiting">
                  {text.outdated(
                    names(outdated.map((place) => text.places[place])),
                    outdated.length,
                  )}
                </Notice>
              )}
              {order.map((place) =>
                places.includes(place) ? (
                  <Fragment key={place}>{fieldOf(place)}</Fragment>
                ) : (
                  pakshis[place] && (
                    <Locked key={place} title={text.places[place]}>
                      <span lang={language} dir="auto">
                        {pakshis[place]}
                      </span>
                    </Locked>
                  )
                ),
              )}
              <Locked title={text.facts}>{isSite ? text.siteBelow : text.below}</Locked>
            </Form>
          )}
        </div>
        <div className={clsx("xl:sticky xl:top-4", !isFixed && side === "edit" && "max-xl:hidden")}>
          <EmailPreview email={email} language={language} sentences={sentences} />
        </div>
      </div>
    </Page>
  );
}

/** What is always in the email, and only the site or Pakshi can change. */
const Locked = ({ title, children }: { title: string; children: ReactNode }) => (
  <div className="border-border bg-canvas rounded-ui flex gap-2.5 border border-dashed p-3">
    <LockKeyhole aria-hidden className="text-muted-foreground mt-0.5 size-4 shrink-0" />
    <div className="min-w-0">
      <p className="font-medium">{title}</p>
      <p className="text-muted-foreground text-pretty wrap-anywhere whitespace-pre-line">
        {children}
      </p>
    </div>
  </div>
);

/** The form that sends it, where staff also find who else hears about an answer. */
function UsedBy({ id }: { id: string }) {
  const text = useWords(words);
  const form = useFormReplies().forms?.find(({ siteReply }) => siteReply?.id === id);
  return (
    form && (
      <>
        {text.usedBy}{" "}
        <TextLink
          link={<Link to="/records/$collection/settings" params={{ collection: form.name }} />}
        >
          {form.label}
        </TextLink>
      </>
    )
  );
}
