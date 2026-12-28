import { StaffRefusal } from "@repo/staff-client";
import {
  CheckField,
  Form,
  LongTextField,
  Notice,
  RadioField,
  Section,
  TextField,
  useForm,
  useUi,
} from "@repo/ui";
import { useQueryClient } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";

import { api, ask, type Answer } from "../api.ts";
import { forEmail, shownIn, shownValue } from "../emails/sentences.ts";
import { useWords } from "../i18n/words.ts";
import { atFields } from "../saving/refused.ts";
import { useSite, useSiteLanguageName } from "../shell/site.ts";
import { words } from "./words.ts";

type Saved = Answer<"forms.settings">;
type Told = "staff" | "addresses" | "nobody";

const kindOf = (notify: Saved["sitesNotify"]): Told =>
  notify === "staff" ? "staff" : notify.length ? "addresses" : "nobody";
const linesOf = (text: string) =>
  text
    .split(/[\n,;]/u)
    .map((line) => line.trim())
    .filter(Boolean);

interface SettingsFormProps {
  collection: string;
  saved: Saved;
}

/** Each text in each language is a field of its own, so that two people can write at once. */
export function SettingsForm({ collection, saved }: SettingsFormProps) {
  const text = useWords(words);
  const client = useQueryClient();
  const { languages } = useSite();
  const languageName = useSiteLanguageName();
  const { sitesNotify, sendsEmails, repliesTo, siteReply, values, thanks, reply, stray } = saved;
  const { language: ofStudio } = useUi();
  const now = saved.notify ?? sitesNotify;
  const hasReply = Object.keys(reply).length > 0;

  const form = useForm<
    { notify: Told | null; addresses: string; replies: boolean } & Record<
      `thanks/${string}` | `reply/${string}`,
      string
    >
  >({
    saved: {
      notify: kindOf(now),
      addresses: now === "staff" ? "" : now.join("\n"),
      replies: !siteReply && hasReply,
      ...Object.fromEntries(
        languages.flatMap((language) => [
          [`thanks/${language}`, thanks[language] ?? ""],
          [`reply/${language}/subject`, shownIn(reply[language]?.subject, values, language)],
          [`reply/${language}/text`, shownIn(reply[language]?.text, values, language)],
        ]),
      ),
    },
    required: ["notify"],
    check: ({ notify, addresses, replies, ...written }) => ({
      addresses: notify === "addresses" && !linesOf(addresses).length ? text.oneAddress : undefined,
      ...(!siteReply &&
        replies && {
          [`reply/${languages[0]}/subject`]: written[`reply/${languages[0]}/subject`]?.trim()
            ? undefined
            : text.needsReply,
          [`reply/${languages[0]}/text`]: written[`reply/${languages[0]}/text`]?.trim()
            ? undefined
            : text.needsReply,
        }),
    }),
    save: async ({ notify, addresses, replies, ...written }) => {
      const wanted =
        notify === "staff" ? "staff" : notify === "addresses" ? linesOf(addresses) : [];
      const inEach = <Words,>(read: (language: string) => Words) =>
        Object.fromEntries(languages.map((language) => [language, read(language)]));
      const said = (spot: `reply/${string}`) => forEmail(written[spot] ?? "", values);
      const query = ask("forms.settings", { collection });
      try {
        const refused = await atFields(async () => {
          await api.call("forms.save_settings", {
            collection,
            revision: saved.revision,
            // What the website says itself goes on following it.
            notify: String(wanted) === String(sitesNotify) ? null : wanted,
            thanks: inEach((language) => written[`thanks/${language}`] ?? ""),
            reply: siteReply
              ? reply
              : replies
                ? inEach((language) => ({
                    subject: said(`reply/${language}/subject`),
                    text: said(`reply/${language}/text`),
                  }))
                : {},
          });
        });
        if (notify === "addresses" && refused?.mistakes.notify) {
          const { notify: error, ...other } = refused.mistakes;
          return { mistakes: { ...other, addresses: error } };
        }
        if (refused) return refused;
      } catch (error) {
        if (!(error instanceof StaffRefusal) || error.code !== "condition") throw error;
        await client.query({ ...query, staleTime: 0 });
        return { problem: text.settingsClash };
      }
      await client.invalidateQueries({ queryKey: query.queryKey });
      return undefined;
    },
  });
  const inLanguage = (label: string, language: string) => ({
    label: languages.length > 1 ? text.inLanguage(label, languageName(language)) : label,
    lang: language,
  });
  return (
    <Form form={form}>
      <Section title={text.whoHears} description={text.whoHearsWhy}>
        {sendsEmails ? (
          <div className="grid gap-5">
            {kindOf(now) === "nobody" && <Notice tone="waiting">{text.nobodyHears}</Notice>}
            <RadioField
              label={text.goesTo}
              choices={[
                { value: "staff", label: text.toStaff, hint: text.toStaffHint },
                { value: "addresses", label: text.toAddresses },
                { value: "nobody", label: text.toNobody, hint: text.toNobodyHint },
              ]}
              {...form.field("notify")}
            />
            {form.values.notify === "addresses" && (
              <LongTextField
                label={text.addresses}
                hint={text.addressesHint}
                rows={3}
                {...form.field("addresses")}
                isRequired
              />
            )}
          </div>
        ) : (
          <Notice>{text.sendsNone}</Notice>
        )}
      </Section>
      <Section title={text.afterSending} description={text.afterSendingWhy}>
        <div className="grid gap-5">
          {languages.map((language) => (
            <LongTextField
              key={language}
              {...inLanguage(text.whatTheyRead, language)}
              rows={3}
              {...form.field(`thanks/${language}`)}
            />
          ))}
        </div>
      </Section>
      {sendsEmails && (
        <Section title={text.autoReply} description={text.autoReplyWhy}>
          {repliesTo === null ? (
            <Notice>{text.noAddressAsked}</Notice>
          ) : siteReply ? (
            <div className="grid gap-5">
              <Notice
                title={siteReply.title}
                actions={[
                  {
                    label: text.openReply,
                    link: <Link to="/emails/$id" params={{ id: siteReply.id }} />,
                  },
                ]}
              >
                {text.siteReply(repliesTo)}
              </Notice>
              {hasReply && (
                <details>
                  <summary className="cursor-pointer">{text.inactiveReply}</summary>
                  <p className="mt-2">{text.inactiveWhy}</p>
                  {Object.entries(reply).map(([language, { subject, text: body }]) => (
                    <div key={language} className="mt-3 wrap-anywhere" lang={language} dir="auto">
                      <p className="font-semibold">
                        {text.inLanguage(subject, languageName(language))}
                      </p>
                      <p className="whitespace-pre-wrap">{body}</p>
                    </div>
                  ))}
                </details>
              )}
            </div>
          ) : (
            <div className="grid gap-5">
              <CheckField
                label={text.replies}
                hint={text.repliesHint(repliesTo)}
                {...form.field("replies")}
              />
              {stray.length > 0 && (
                <Notice tone="waiting">
                  {text.strayInReply(new Intl.ListFormat(ofStudio).format(stray))}
                </Notice>
              )}
              {form.values.replies &&
                languages.map((language, at) => {
                  const pieces = values.map(({ label }) => ({
                    label,
                    text: shownValue(label, language),
                  }));
                  return (
                    <div key={language} className="grid gap-3">
                      <TextField
                        {...inLanguage(text.subjectOf, language)}
                        pieces={pieces}
                        {...form.field(`reply/${language}/subject`)}
                        isRequired={at === 0}
                      />
                      <LongTextField
                        {...inLanguage(text.replyText, language)}
                        pieces={pieces}
                        {...form.field(`reply/${language}/text`)}
                        isRequired={at === 0}
                      />
                    </div>
                  );
                })}
            </div>
          )}
        </Section>
      )}
    </Form>
  );
}
