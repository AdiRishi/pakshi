import {
  Button,
  DataTable,
  Facts,
  Mark,
  SidePanel,
  useFormat,
  type ListView,
  type SavedView,
} from "@repo/ui";
import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { getRouteApi, Link } from "@tanstack/react-router";

import { useWords } from "../i18n/words.ts";
import { toAddress, toView, type ListAddress } from "../lists/address.ts";
import { useWhileHere } from "../lists/use-while-here.ts";
import { words as ofLists } from "../lists/words.ts";
import { usePageNames } from "../shell/menu.tsx";
import { Page } from "../shell/page.tsx";
import { useSite, useSiteLanguageName } from "../shell/site.ts";
import { emailsQuery, historyQuery, nameOf, type Delivery } from "./data.ts";
import { needsLook, toneOf } from "./outcome.ts";
import { words } from "./words.ts";

const route = getRouteApi("/studio/emails/history");

/** What became of the last emails. Whom they went to and what they said isn't kept. */
export function EmailHistoryPage() {
  const text = useWords(words);
  const { all } = useWords(ofLists);
  const { emails: title } = usePageNames();
  const { moment, number } = useFormat();
  const { languages } = useSite();
  const languageName = useSiteLanguageName();
  const navigate = route.useNavigate();
  const whileHere = useWhileHere();
  const address = route.useSearch();
  const view = toView(address, "all");
  const { email } = view.filters;
  const [chosen] = email && "choices" in email ? email.choices : [];
  const query = useQuery({ ...historyQuery(chosen), placeholderData: keepPreviousData });
  const { data: emails = [] } = useQuery(emailsQuery);

  const emailOf = ({ template }: Delivery) =>
    template === null ? undefined : emails.find(({ id }) => nameOf(id) === nameOf(template));
  const titleOf = (one: Delivery) =>
    emailOf(one)?.title ??
    (one.template === null || one.template.startsWith("site.") ? text.bySite : text.toTeam);
  const isOlder = (one: Delivery) => {
    const now = emailOf(one);
    return now !== undefined && now.id !== one.template;
  };

  const views: readonly (SavedView & { readonly shows: (one: Delivery) => boolean })[] = [
    { id: "all", name: all, view: {}, shows: () => true },
    {
      id: "look",
      name: text.needsLook,
      view: {},
      shows: needsLook,
      empty: { title: text.allWent },
    },
    { id: "tests", name: text.tests, view: {}, shows: ({ test }) => test },
  ];
  const open = views.find(({ id }) => id === view.id) ?? views[0];
  const show = (next: ListAddress) => whileHere(() => navigate({ search: next, replace: true }));
  const one = query.data?.find(({ id }) => id === address.open);
  return (
    <Page
      title={text.history}
      facts={text.historyWhy}
      back={{ label: title, link: <Link to="/emails" /> }}
    >
      <DataTable
        label={text.history}
        rows={query.data?.filter((delivery) => open?.shows(delivery))}
        title={{
          name: "email",
          label: text.email,
          textOf: titleOf,
          saysMore: ({ queuedAt }) => moment(queuedAt),
          linkTo: ({ id }) => <Link to="/emails/history" search={{ ...address, open: id }} />,
        }}
        columns={[
          { name: "at", label: text.queued, onPhone: "below", cell: (row) => moment(row.queuedAt) },
          ...(languages.length > 1
            ? [
                {
                  name: "language",
                  label: text.language,
                  onPhone: "hidden" as const,
                  cell: ({ language }: Delivery) => language !== null && languageName(language),
                },
              ]
            : []),
          {
            name: "test",
            label: text.kind,
            onPhone: "below",
            cell: ({ test }) => (test ? text.test : text.forVisitor),
          },
          {
            name: "state",
            label: text.outcome,
            onPhone: "beside",
            cell: (row) => <Mark tone={toneOf(row)}>{text.outcomes[row.state]}</Mark>,
          },
        ]}
        filters={[
          {
            name: "email",
            label: text.email,
            kind: "choice",
            takesOne: true,
            choices: emails.map(({ id, title: label }) => ({ value: id, label })),
          },
        ]}
        view={{ ...view, id: open?.id ?? "all" }}
        onView={(next: ListView) => show(toAddress(next))}
        views={views}
        isLoading={query.isPlaceholderData}
        error={query.error}
        onRetry={async () => {
          await query.refetch();
        }}
        empty={{ title: text.nothingSent, text: text.nothingSentWhy }}
      />
      {one && (
        <SidePanel
          isOpen
          onOpenChange={(isOpen) => {
            if (!isOpen) show({ ...address, open: undefined });
          }}
          title={titleOf(one)}
          description={one.test ? text.test : text.forVisitor}
        >
          <Mark tone={toneOf(one)}>{text.outcomes[one.state]}</Mark>
          <p className="text-pretty">{text.why[one.state]}</p>
          {one.trouble !== null && <p className="text-pretty">{text.troubles[one.trouble]}</p>}
          <Facts
            items={[
              [text.queued, moment(one.queuedAt)],
              [text.changedAt, moment(one.updatedAt)],
              [text.attempts, one.attempts > 0 && number(one.attempts)],
              [text.language, one.language !== null && languageName(one.language)],
              [text.wording, isOlder(one) && text.older],
            ]}
          />
          <div className="flex flex-wrap gap-2">
            <OpenEmail id={emailOf(one)?.id} language={one.language} label={text.openEmail} />
            {(one.state === "failed" || one.state === "refused") && (
              <Button label={text.connections} link={<Link to="/settings/connections" />} />
            )}
          </div>
        </SidePanel>
      )}
    </Page>
  );
}

const OpenEmail = ({
  id,
  language,
  label,
}: {
  id: string | undefined;
  language: string | null;
  label: string;
}) =>
  id !== undefined && (
    <Button
      label={label}
      link={
        <Link to="/emails/$id" params={{ id }} search={language === null ? {} : { language }} />
      }
    />
  );
