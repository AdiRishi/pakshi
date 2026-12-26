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
import { useMemo } from "react";

import { api } from "../../api.ts";
import { usePreviewRoom } from "../../components/use-width.ts";
import { useWords } from "../../i18n/words.ts";
import { atFields } from "../../saving/refused.ts";
import { useMe } from "../../shell/me.ts";
import { Page } from "../../shell/page.tsx";
import { useSiteLanguageName } from "../../shell/site.ts";
import { words as settingsWords } from "../words.ts";
import { emailQuery, refreshEmails, type OpenedEmail } from "./data.ts";
import { EmailPreview } from "./preview.tsx";
import {
  draftOf,
  forEmail,
  pakshisSentences,
  sentencesNow,
  shownValue,
  type Place,
  type Sentences,
} from "./sentences.ts";
import { words } from "./words.ts";

const route = getRouteApi("/studio/settings/emails/$id");

export function EmailPage() {
  const { id } = route.useParams();
  const { language } = route.useSearch();
  const query = useQuery(emailQuery(id));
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
  const client = useQueryClient();
  const navigate = route.useNavigate();
  const languageName = useSiteLanguageName();
  const hasRoom = usePreviewRoom();
  const { id, title, when, places, values, languages } = email;
  const { language, outdated } = shown;
  const isFixed = places.length === 0;

  const saved = useMemo<Readonly<Record<string, Sentences>>>(
    () => Object.fromEntries(languages.map((one) => [one.language, sentencesNow(one, values)])),
    [languages, values],
  );
  const pakshis = pakshisSentences(shown, values);
  const form = useForm({
    saved,
    save: async (all, changes) => {
      const edited = Object.keys(changes).flatMap((tag) => {
        const sentences = all[tag];
        return sentences ? [[tag, forEmail(sentences, values)] as const] : [];
      });
      // Only the note can be empty. Pakshi says something in every other place.
      const missing = edited.flatMap(([tag, sentences]) =>
        places
          .filter((place) => place !== "note" && !sentences[place].trim())
          .map((place) => [`${tag}.${place}`, texts.form.missing] as const),
      );
      const refused = missing.length
        ? { mistakes: Object.fromEntries(missing) }
        : await atFields(async () => {
            await api.call("email.change", { id, texts: Object.fromEntries(edited) });
            await refreshEmails(client);
          });
      if (!refused) return undefined;
      const mistakes = Object.entries(refused.mistakes).map(
        ([path, mistake]) => [path.replace(/^texts\./u, ""), mistake] as const,
      );
      // Its fields have to be there before the first mistake gets the focus.
      const [wrong] = mistakes[0]?.[0].split(".") ?? [];
      if (wrong !== undefined && !mistakes.some(([path]) => path.startsWith(`${language}.`)))
        await navigate({ search: { language: wrong }, ignoreBlocker: true });
      return { mistakes: Object.fromEntries(mistakes) };
    },
  });

  const { value: sentences, onChange } = form.field(language);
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
    value: sentences[place],
    onChange: (value: string) => onChange({ ...sentences, [place]: value }),
    error: form.mistakeAt(`${language}.${place}`),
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
                onAction: () => onChange(pakshis),
              },
            ]),
        {
          label: text.sendToMyself,
          icon: <Send aria-hidden />,
          onAction: async () => {
            await api.call("email.send_to_myself", draftOf(email, language, sentences));
            toast.success(text.isSent(me.email));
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
      {...(hasRoom && { preview })}
    >
      {isFixed ? (
        <Notice title={text.fixed}>{text.fixedWhy}</Notice>
      ) : (
        <div className="grid max-w-xl gap-5">
          {lost.length > 0 && (
            <Notice tone="waiting">
              {text.outdated(new Intl.ListFormat(studioLanguage).format(lost), lost.length)}
            </Notice>
          )}
          <Form key={language} form={form}>
            <TextField {...fieldOf("subject")} pieces={pieces} />
            {has("heading") && <TextField {...fieldOf("heading")} pieces={pieces} />}
            {has("opening") && <LongTextField {...fieldOf("opening")} pieces={pieces} />}
            {has("note") && (
              <LongTextField {...fieldOf("note")} hint={text.noteHint} rows={2} pieces={pieces} />
            )}
            {has("button") && <TextField {...fieldOf("button")} hint={text.buttonHint} />}
          </Form>
          <p className="text-muted-foreground">{text.below}</p>
        </div>
      )}
      {!hasRoom && <div className="mt-8">{preview}</div>}
    </Page>
  );
}
