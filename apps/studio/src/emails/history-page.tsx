import {
  Button,
  DataTable,
  Facts,
  Failed,
  Mark,
  SidePanel,
  useFormat,
  type ListView,
  type SavedView,
} from "@repo/ui";
import { useQuery } from "@tanstack/react-query";
import { getRouteApi, Link } from "@tanstack/react-router";

import { ask } from "../api.ts";
import { useWords } from "../i18n/words.ts";
import { toAddress, toView, type ListAddress } from "../lists/address.ts";
import { useWhileHere } from "../lists/use-while-here.ts";
import { words as ofLists } from "../lists/words.ts";
import { linkToRecord } from "../records/link.ts";
import { useCan } from "../shell/me.ts";
import { usePageNames } from "../shell/menu.tsx";
import { Page } from "../shell/page.tsx";
import { useCollection, useSite, useSiteLanguageName } from "../shell/site.ts";
import { emailsQuery, useHistory, nameOf, type Delivery } from "./data.ts";
import { needsLook, toneOf } from "./outcome.ts";
import { SavedCopy } from "./saved-copy.tsx";
import { words } from "./words.ts";

const route = getRouteApi("/studio/emails/history");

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
  const { communication } = address;
  const canRead = useCan()("settings.email_copies");
  const query = useHistory({
    ...(chosen && { id: chosen }),
    ...(communication && { communication }),
    ...(view.id === "look" && { problems: true }),
    ...(view.id === "tests" && { tests: true }),
  });
  const { rows, summary = [] } = query.data ?? {};
  const refresh = async () => {
    await query.refetch();
  };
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

  const total = summary.reduce((count, one) => count + one.count, 0);
  const matching =
    view.id === "look"
      ? summary.filter(needsLook).reduce((count, one) => count + one.count, 0)
      : total;
  const failed = summary.find((one) => one.state === "failed")?.count ?? 0;
  const failedBeforeQueue =
    rows && !query.hasNextPage && failed > rows.filter((one) => one.state === "failed").length;
  const views: readonly SavedView[] = [
    { id: "all", name: all, view: {} },
    {
      id: "look",
      name: text.needsLook,
      view: {},
      empty: { title: failedBeforeQueue ? text.batchFailed : text.allWent },
    },
    { id: "tests", name: text.tests, view: {} },
  ];
  const open = views.find(({ id }) => id === view.id);
  const show = (next: ListAddress) =>
    whileHere(() => navigate({ search: { ...next, communication }, replace: true }));
  const one = !query.error && rows?.find(({ id }) => id === address.open);
  return (
    <Page
      title={communication ? text.summary : text.history}
      facts={communication ? text.summaryWhy : text.historyWhy}
      back={
        communication
          ? { label: text.history, link: <Link to="/emails/history" /> }
          : { label: title, link: <Link to="/emails" /> }
      }
      actions={[{ label: text.refresh, onAction: refresh }]}
    >
      {total > 0 && !query.error && (
        <dl className="ui-panel flex flex-wrap gap-x-8 gap-y-3">
          <div>
            <dt className="text-muted-foreground">{text.total}</dt>
            <dd className="text-xl font-semibold tabular-nums">{number(total)}</dd>
          </div>
          {summary.map((one) => (
            <div key={one.state}>
              <dt>
                <Mark tone={toneOf(one)}>{text.outcomes[one.state]}</Mark>
              </dt>
              <dd className="text-xl font-semibold tabular-nums">{number(one.count)}</dd>
            </div>
          ))}
        </dl>
      )}
      <DataTable
        label={text.history}
        rows={rows}
        total={matching}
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
        isLoading={query.isFetching}
        error={query.error}
        onRetry={refresh}
        empty={
          failedBeforeQueue
            ? { title: text.batchFailed }
            : summary.some((one) => one.state === "queued")
              ? { title: text.preparingSend }
              : { title: text.nothingSent, text: text.nothingSentWhy }
        }
      />
      {failedBeforeQueue && rows.length > 0 && <p>{text.batchFailed}</p>}
      {query.hasNextPage && rows && rows.length < matching && (
        <Button
          label={text.more}
          isDisabled={query.isFetching}
          onAction={async () => {
            await query.fetchNextPage();
          }}
        />
      )}
      {one && (
        <SidePanel
          key={one.id}
          isWide={canRead}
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
            {!communication && (
              <Button
                label={text.viewSend}
                link={<Link to="/emails/history" search={{ communication: one.communication }} />}
              />
            )}
            <OpenEmail id={emailOf(one)?.id} language={one.language} label={text.openEmail} />
            {needsLook(one) && (
              <Button label={text.connections} link={<Link to="/settings/connections" />} />
            )}
          </div>
          {needsLook(one) && <Source delivery={one.id} />}
          {canRead && one.attempts > 0 && <SavedCopy key={one.attempts} delivery={one} />}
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

function Source({ delivery }: { delivery: string }) {
  const text = useWords(words);
  const { data, error, isFetching, refetch } = useQuery({
    ...ask("email.source", { delivery }),
    gcTime: 0,
    staleTime: 0,
  });
  const collection = useCollection(data?.collection ?? "");
  if (error)
    return (
      <Failed
        error={error}
        onRetry={async () => {
          await refetch();
        }}
      />
    );
  if (!data || isFetching || !collection) return null;
  return <Button label={text.openRecord} link={<Link {...linkToRecord(collection, data.id)} />} />;
}
