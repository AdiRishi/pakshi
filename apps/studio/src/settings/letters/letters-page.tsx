import { download, Fields, Form, Loaded, LongTextField, useForm } from "@repo/ui";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Download } from "lucide-react";

import { useWords } from "../../i18n/words.ts";
import { letters, refreshLetters, setupQuery } from "../../letters/data.ts";
import type { Setup } from "../../letters/pretended.ts";
import { Page } from "../../shell/page.tsx";
import { useSite, useSiteLanguageName } from "../../shell/site.ts";
import { useBackToSettings } from "../back.tsx";
import { words as settingsWords } from "../words.ts";
import { words } from "./words.ts";

/** What stands in every letter, and what people agree to before they get one. */
export function LetterSettings() {
  const text = useWords(words);
  const { pages } = useWords(settingsWords);
  const query = useQuery(setupQuery);
  return (
    <Page
      title={pages.letters}
      back={useBackToSettings()}
      saving={{ done: text.done }}
      actions={[
        {
          label: text.download,
          icon: <Download aria-hidden />,
          onAction: () =>
            download({
              name: "letters.csv",
              type: "text/csv",
              content: "email,said yes,where,words,confirmed,stopped\n",
            }),
        },
      ]}
    >
      <Loaded from={query}>{(setup) => <SetupForm setup={setup} />}</Loaded>
    </Page>
  );
}

function SetupForm({ setup: { address, promise } }: { setup: Setup }) {
  const text = useWords(words);
  const client = useQueryClient();
  const { languages } = useSite();
  const languageName = useSiteLanguageName();
  const form = useForm<Pick<Setup, "address" | "promise">>({
    saved: { address, promise },
    required: ["address"],
    check: (values) =>
      Object.fromEntries(
        languages
          .filter((language) => !values.promise[language]?.trim())
          .map((language) => [`promise.${language}`, text.noPromise]),
      ),
    save: async (values) => {
      await letters.call("letters.save_setup", values);
      await refreshLetters(client);
    },
  });
  const { values } = form;
  return (
    <div className="max-w-2xl">
      <Form form={form}>
        <LongTextField
          label={text.address}
          hint={text.addressHint}
          rows={4}
          {...form.field("address")}
        />
        <Fields title={text.promise} description={text.promiseWhy}>
          {languages.map((language) => (
            <LongTextField
              key={language}
              label={text.inLanguage(languageName(language))}
              lang={language}
              rows={2}
              value={values.promise[language] ?? ""}
              error={form.mistakeAt(`promise.${language}`)}
              onChange={(next) => form.change("promise", { ...values.promise, [language]: next })}
            />
          ))}
        </Fields>
      </Form>
    </div>
  );
}
