import { DataTable, Mark, Notice, TextLink, useUi, type SavedView } from "@repo/ui";
import { useQuery } from "@tanstack/react-query";
import { getRouteApi, Link } from "@tanstack/react-router";
import { Files, History, ImageIcon, SquarePen } from "lucide-react";
import { useState, type ReactElement } from "react";

import type { Answer } from "../api.ts";
import { useWords } from "../i18n/words.ts";
import { toAddress, toView } from "../lists/address.ts";
import { useWhileHere } from "../lists/use-while-here.ts";
import { words as ofLists } from "../lists/words.ts";
import { toneOfEmails } from "../settings/connections-page.tsx";
import { words as ofSettings } from "../settings/words.ts";
import { usePageNames } from "../shell/menu.tsx";
import { Page } from "../shell/page.tsx";
import { useSite, useSiteLanguageName } from "../shell/site.ts";
import { emailsQuery, emailStandingQuery, useFormReplies } from "./data.ts";
import { LogoDialog } from "./logo.tsx";
import { words } from "./words.ts";

const route = getRouteApi("/studio/emails/");

const groups = ["shop", "payments", "site", "accounts"] as const;

interface Row {
  readonly id: string;
  readonly title: string;
  readonly when: string;
  readonly group: string;
  readonly link: ReactElement;
  readonly languages: readonly string[];
  readonly wording: "fixed" | "original" | "own";
  /** The form that sends it, if one does. */
  readonly form?: { readonly name: string; readonly label: string } | undefined;
}

/** Every email that the website sends to visitors, also the replies that belong to a form. */
export function EmailsPage() {
  const text = useWords(words);
  const { all } = useWords(ofLists);
  const { emails: title } = usePageNames();
  const { language } = useUi();
  const languageName = useSiteLanguageName();
  const { languages } = useSite();
  const navigate = route.useNavigate();
  const whileHere = useWhileHere();
  const address = route.useSearch();
  const view = toView(address, "all");
  const emails = useQuery(emailsQuery);
  const replies = useFormReplies();
  const standing = useQuery(emailStandingQuery);
  const [changesLogo, setChangesLogo] = useState(false);

  const written = emails.data?.map((one): Row => ({
    ...one,
    group: one.id.split(".")[0] ?? "",
    link: <Link to="/emails/$id" params={{ id: one.id }} />,
    wording: !one.editable ? "fixed" : one.changed.length ? "own" : "original",
    form: replies.forms?.find(({ siteReply }) => siteReply?.id === one.id),
  }));
  const ofForms = replies.forms
    ?.filter((form) => form.siteReply === null && form.languages.length > 0)
    .map((form): Row => ({
      id: `form ${form.name}`,
      title: text.replyOf(form.label),
      when: text.replyWhen,
      group: "site",
      link: <Link to="/records/$collection/settings" params={{ collection: form.name }} />,
      languages: form.languages,
      wording: "own",
      form,
    }));
  const place = ({ group }: Row) => groups.findIndex((one) => one === group);
  const rows =
    written &&
    ofForms &&
    [...written, ...ofForms].toSorted((one, other) => place(one) - place(other));

  const missing = (row: Row) => languages.filter((one) => !row.languages.includes(one));
  const views: readonly (SavedView & { readonly shows: (row: Row) => boolean })[] = [
    { id: "all", name: all, view: {}, shows: () => true },
    ...groups
      .filter((group) => rows?.some((row) => row.group === group))
      .map((group) => ({
        id: group,
        name: text.groups[group],
        view: {},
        shows: (row: Row) => row.group === group,
      })),
    {
      id: "own",
      name: text.ownWords,
      view: {},
      shows: ({ wording }) => wording === "own",
      empty: { title: text.noOwn, text: text.noOwnWhy },
    },
    ...(rows?.some((row) => missing(row).length)
      ? [
          {
            id: "missing",
            name: text.missing,
            view: {},
            shows: (row: Row) => missing(row).length > 0,
          },
        ]
      : []),
  ];
  const open = views.find(({ id }) => id === view.id) ?? views[0];
  const wanted = view.search.trim().toLocaleLowerCase(language);
  const names = (tags: readonly string[]) =>
    new Intl.ListFormat(language).format(tags.map(languageName));
  const state = standing.data;

  return (
    <Page
      title={title}
      facts={state?.from != null && text.from(state.from)}
      mainAction={{
        label: text.compose,
        icon: <SquarePen aria-hidden />,
        link: <Link to="/emails/drafts/$id" params={{ id: "new" }} />,
      }}
      actions={[
        { label: text.drafts, icon: <Files aria-hidden />, link: <Link to="/emails/drafts" /> },
        { label: text.history, icon: <History aria-hidden />, link: <Link to="/emails/history" /> },
      ]}
      more={[
        [
          {
            label: text.logo,
            icon: <ImageIcon aria-hidden />,
            onAction: () => setChangesLogo(true),
          },
        ],
      ]}
    >
      {state && <Trouble standing={state} />}
      <DataTable
        label={title}
        rows={rows?.filter(
          (row) =>
            open?.shows(row) &&
            [row.title, row.when, row.form?.label ?? ""].some((one) =>
              one.toLocaleLowerCase(language).includes(wanted),
            ),
        )}
        title={{
          name: "title",
          label: text.email,
          textOf: (row) => row.title,
          linkTo: (row) => row.link,
        }}
        columns={[
          {
            name: "when",
            label: text.when,
            isText: true,
            onPhone: "below",
            cell: (row) => row.when,
          },
          ...(rows?.some(({ form }) => form)
            ? [
                {
                  name: "form",
                  label: text.form,
                  onPhone: "hidden" as const,
                  cell: ({ form }: Row) =>
                    form && (
                      <TextLink
                        link={
                          <Link
                            to="/records/$collection/settings"
                            params={{ collection: form.name }}
                          />
                        }
                      >
                        {form.label}
                      </TextLink>
                    ),
                },
              ]
            : []),
          ...(languages.length > 1
            ? [
                {
                  name: "languages",
                  label: text.inLanguages,
                  onPhone: "hidden" as const,
                  cell: (row: Row) =>
                    missing(row).length ? (
                      <Mark tone="waiting">{text.without(names(missing(row)))}</Mark>
                    ) : (
                      names(row.languages)
                    ),
                },
              ]
            : []),
          {
            name: "wording",
            label: text.wording,
            onPhone: "beside",
            cell: ({ wording }) =>
              wording === "own" ? (
                <Mark tone="good">{text.ownWords}</Mark>
              ) : (
                <span className="text-muted-foreground">{text.wordings[wording]}</span>
              ),
          },
        ]}
        search={text.search}
        view={{ ...view, id: open?.id ?? "all" }}
        onView={(next) => whileHere(() => navigate({ search: toAddress(next), replace: true }))}
        views={views}
        error={emails.error ?? replies.error}
        onRetry={async () => {
          await Promise.all([emails.refetch(), replies.refetch()]);
        }}
        empty={{ title: text.none, text: text.noneWhy }}
      />
      <LogoDialog isOpen={changesLogo} onOpenChange={setChangesLogo} />
    </Page>
  );
}

/** Why visitors get no emails at the moment, if somebody has to do something about it. */
function Trouble({ standing }: { standing: Answer<"email.standing"> }) {
  const text = useWords(words);
  const { emailStates, sends, sendsNone, sendsNoneWhy } = useWords(ofSettings);
  const { state, from, why } = standing;
  if (from === null) return <Notice title={sendsNone}>{sendsNoneWhy}</Notice>;
  if (state === "pretend") return <Notice>{sends.pretend()}</Notice>;
  const tone = toneOfEmails(standing);
  if (tone === "good" || state === "unused") return null;
  return (
    <Notice
      tone={tone}
      title={emailStates[state]}
      actions={[{ label: text.connections, link: <Link to="/settings/connections" /> }]}
    >
      {why ?? (state === "refused" ? text.lookThere : sends[state](from))}
    </Notice>
  );
}
