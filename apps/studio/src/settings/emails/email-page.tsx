import { StaffRefusal } from "@repo/staff-client";
import {
  Form,
  Loaded,
  LongTextField,
  Notice,
  PageTabs,
  TextField,
  toast,
  useForm,
  useUi,
} from "@repo/ui";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { getRouteApi, Link } from "@tanstack/react-router";
import { Send, Undo2 } from "lucide-react";

import { api } from "../../api.ts";
import { usePreviewRoom } from "../../components/use-width.ts";
import { useWords } from "../../i18n/words.ts";
import { useMe } from "../../shell/me.ts";
import { Page } from "../../shell/page.tsx";
import { useSiteLanguageName } from "../../shell/site.ts";
import { words as settingsWords } from "../words.ts";
import {
  emailQuery,
  emailsQuery,
  emailStandingQuery,
  refreshEmails,
  type OpenedEmail,
} from "./data.ts";
import { EmailPreview } from "./preview.tsx";
import {
  draftOf,
  forEmail,
  inEveryPlace,
  pakshisSentences,
  sentencesNow,
  shownValue,
  spotOf,
  withDistinctLabels,
  type Place,
  type Spot,
} from "./sentences.ts";
import { words } from "./words.ts";

const route = getRouteApi("/studio/settings/emails/$id");

export function EmailPage() {
  const { id } = route.useParams();
  const { language } = route.useSearch();
  const query = useQuery({ ...emailQuery(id), select: withDistinctLabels });
  return (
    <Loaded from={query}>
      {(email) => {
        const shown =
          email.languages.find((one) => one.language === language) ?? email.languages[0];
        return shown && <EmailForm key={id} email={email} shown={shown} />;
      }}
    </Loaded>
  );
}

interface EmailFormProps {
  email: OpenedEmail;
  /** The language that somebody looks at. The others are kept while they do. */
  shown: OpenedEmail["languages"][number];
}

function EmailForm({ email, shown }: EmailFormProps) {
  const text = useWords(words);
  const { emails } = useWords(settingsWords).pages;
  const { texts, language: studioLanguage } = useUi();
  const me = useMe();
  const standing = useQuery(emailStandingQuery);
  const client = useQueryClient();
  const navigate = route.useNavigate();
  const languageName = useSiteLanguageName();
  const hasRoom = usePreviewRoom();
  const { id, title, when, places, values, languages } = email;
  const { language, outdated } = shown;
  const isFixed = places.length === 0;
  const isSite = id.startsWith("site.");

  const form = useForm<Readonly<Record<Spot, string>>>({
    saved: Object.fromEntries(
      languages.flatMap((one) => {
        const sentences = sentencesNow(one, values);
        return places.map((place) => [spotOf(one.language, place), sentences[place]] as const);
      }),
    ),
    save: async (_, changes) => {
      const edited = languages.flatMap(({ language: tag, texts: own, pakshis }) =>
        places.flatMap((place) => {
          const spot = spotOf(tag, place);
          const sentence = changes[spot];
          if (sentence === undefined) return [];
          const required = place !== "note" || Boolean(pakshis.note?.trim());
          return [
            {
              spot,
              tag,
              place,
              required,
              from: own[place] ?? null,
              to: forEmail(sentence, values),
            },
          ];
        }),
      );
      const show = async (spot: string | undefined) => {
        const [tag] = spot?.split("/") ?? [];
        if (tag !== undefined && tag !== language)
          await navigate({ search: { language: tag }, ignoreBlocker: true });
      };
      const missing = edited.filter(({ required, to }) => required && !to.trim());
      if (missing.length) {
        await show(missing[0]?.spot);
        return {
          mistakes: Object.fromEntries(missing.map(({ spot }) => [spot, texts.form.missing])),
        };
      }
      const byLanguage = Map.groupBy(edited, ({ tag }) => tag);
      try {
        await api.call("email.change", {
          id,
          texts: Object.fromEntries(
            [...byLanguage].map(([tag, all]) => [
              tag,
              Object.fromEntries(all.map(({ place, from, to }) => [place, { from, to }])),
            ]),
          ),
        });
      } catch (error) {
        if (!(error instanceof StaffRefusal)) throw error;
        if (error.code === "not_found") {
          await client.invalidateQueries({ queryKey: emailsQuery.queryKey });
          return { problem: text.unavailable };
        }
        if (!error.problems.length) throw error;
        // Its fields have to be there before the first mistake gets the focus.
        const wrong = error.problems.map(
          ({ path, message }) => [path.split(".").slice(1).join("/"), message] as const,
        );
        await show(wrong[0]?.[0]);
        if (error.code !== "condition") return { mistakes: Object.fromEntries(wrong) };
        // Each of these fields then shows what the colleague saved.
        await refreshEmails(client);
        return { problem: text.clash };
      }
      await refreshEmails(client);
      return undefined;
    },
  });

  const sentences = inEveryPlace((place) => form.values[spotOf(language, place)] ?? "");
  const pakshis = pakshisSentences(shown, values);
  const preview = (
    <EmailPreview
      key={language}
      email={email}
      language={language}
      sentences={sentences}
      isBeside={hasRoom}
    />
  );
  const pieces = values.map(({ label }) => ({ label, text: shownValue(label, language) }));
  const fieldOf = (place: Place) => ({
    label: text.places[place],
    lang: language,
    ...form.field(spotOf(language, place)),
  });
  const has = (place: Place) => places.includes(place);
  const isPakshis = places.every((place) => sentences[place] === pakshis[place]);
  const lost = outdated.map((place) => text.places[place]);

  return (
    <Page
      title={title}
      facts={when}
      back={{ label: emails, link: <Link to="/settings/emails" /> }}
      saving={{ done: text.done }}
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
          label: text.sendToMyself,
          icon: <Send aria-hidden />,
          onAction: async () => {
            await api.call("email.send_to_myself", draftOf(email, language, sentences));
            toast.success(standing.data?.state === "pretend" ? text.local : text.isSent(me.email));
          },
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
                  to="/settings/emails/$id"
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
      preview={hasRoom ? preview : null}
    >
      {isFixed ? (
        <Notice title={text.fixed}>
          {isSite
            ? text.siteFixed
            : values.some(({ name }) => name === "code")
              ? text.fixedWhy
              : text.safety}
        </Notice>
      ) : (
        <div className="grid max-w-xl gap-5">
          {lost.length > 0 && (
            <Notice tone="waiting">
              {text.outdated(new Intl.ListFormat(studioLanguage).format(lost), lost.length)}
            </Notice>
          )}
          <Form key={language} form={form}>
            {has("subject") && <TextField {...fieldOf("subject")} pieces={pieces} />}
            {has("heading") && <TextField {...fieldOf("heading")} pieces={pieces} />}
            {has("opening") && <LongTextField {...fieldOf("opening")} pieces={pieces} />}
            {has("note") && (
              <LongTextField {...fieldOf("note")} hint={text.noteHint} rows={2} pieces={pieces} />
            )}
            {has("button") && <TextField {...fieldOf("button")} hint={text.buttonHint} />}
          </Form>
          <p className="text-muted-foreground">{isSite ? text.siteBelow : text.below}</p>
        </div>
      )}
      {!hasRoom && preview}
    </Page>
  );
}
