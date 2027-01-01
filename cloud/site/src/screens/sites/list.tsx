import {
  type Column,
  DataTable,
  Empty,
  type Filter,
  Notice,
  type SavedView,
  useCursorPages,
  useFormat,
} from "@repo/ui";
import { getRouteApi, Link } from "@tanstack/react-router";
import { Plus } from "lucide-react";
import { useAction, useQuery } from "pakshi/react";
import { useState } from "react";

import { useDeeds } from "../../deeds/words";
import { respond } from "../../pages/people";
import { readSites } from "../../pages/sites";
import { siteStates } from "../../projects/states";
import { sayTrouble } from "../../projects/trouble";
import { useWords } from "../../words";
import { useMe } from "../frame/frame";
import { chosenIn, toAddress, toView } from "../frame/list-view";
import { Page } from "../frame/page";
import { words as peopleWords } from "../people/words";
import { words as siteWords } from "../site/words";
import { orSay } from "../use-do";
import { LastAttempt, State } from "./state";
import { words } from "./words";

const route = getRouteApi("/_app/sites/");
type Row = Awaited<ReturnType<typeof readSites>>["items"][number];

export function Sites() {
  const text = useWords(words);
  const site = useWords(siteWords);
  const describe = useDeeds();
  const { momentInside } = useFormat();
  const {
    organizations,
    hasOrganizations,
    waiting,
    isAdministrator,
    canCreateSite,
    canCreateOrganization,
  } = useMe();
  const people = useWords(peopleWords);
  const { offers, invitations } = route.useLoaderData();
  const answer = useAction(respond);
  const notices = invitations.map(({ id, organization, role, by, expiresAt }) => (
    <Notice
      key={id}
      tone="waiting"
      title={people.invitation(organization, people.roles[role])}
      actions={[
        {
          label: people.accept,
          about: organization,
          onAction: async () => {
            await orSay(answer.run)({ id, choice: "accept" });
          },
        },
        {
          label: people.decline,
          about: organization,
          onAction: async () => {
            await orSay(answer.run)({ id, choice: "decline" });
          },
        },
      ]}
    >
      {people.invitationDetail(by, momentInside(expiresAt.getTime()))}
    </Notice>
  ));

  const views: readonly SavedView[] = [
    {
      id: "waiting",
      name: text.waiting,
      view: {},
      count: waiting,
      empty: { title: text.waitingEmpty, text: text.waitingEmptyWhy },
    },
    { id: "all", name: text.all, view: {} },
  ];
  const navigate = route.useNavigate();
  // It stays the same while somebody looks, also once nothing waits any more.
  const [first] = useState(waiting ? "waiting" : "all");
  const view = toView(route.useSearch(), first);
  const { cursor, pages } = useCursorPages(view);
  const state = chosenIn(view, "state");
  const { data, pending, error } = useQuery(readSites, {
    isWaiting: view.id === "waiting",
    search: view.search.trim() || null,
    organization: chosenIn(view, "organization"),
    state: siteStates.find((one) => one === state) ?? null,
    cursor,
  });

  const isNarrowed = view.search !== "" || Object.keys(view.filters).length > 0;
  const isFirst = view.id === "all" && !isNarrowed && data?.total === 0;

  const columns: readonly Column<Row>[] = [
    {
      name: "state",
      label: text.state,
      onPhone: "beside",
      cell: ({ state }) => <State state={state} />,
    },
    {
      name: "attempt",
      label: text.attempt,
      onPhone: "below",
      cell: (row) => {
        const remarks = [
          ...(row.why === null ? [] : [sayTrouble(row.why, site)]),
          ...(row.isRestoring ? [text.restoring] : []),
          ...(row.stoppedDomain === null ? [] : [text.stopped(row.stoppedDomain)]),
          ...(row.cantPay ? [text.cantPay] : []),
          ...(row.needsOwner ? [site.needsOwner] : []),
        ];
        return (
          (row.attempt !== null || remarks.length > 0) && (
            <span className="grid gap-0.5 whitespace-normal md:w-56">
              {row.attempt !== null && <LastAttempt attempt={row.attempt} />}
              {remarks.map((remark) => (
                <span key={remark} className="text-muted-foreground line-clamp-2 wrap-anywhere">
                  {remark}
                </span>
              ))}
            </span>
          )
        );
      },
    },
    {
      name: "address",
      label: text.address,
      onPhone: "below",
      cell: ({ host }) => <span className="text-muted-foreground">{host}</span>,
    },
    ...(hasOrganizations
      ? [
          {
            name: "organization",
            label: text.organization,
            onPhone: "hidden" as const,
            cell: ({ organization }: Row) => organization,
          },
        ]
      : []),
    {
      name: "changed",
      label: text.lastChange,
      onPhone: "below",
      isText: true,
      cell: ({ last }) =>
        last && (
          <span className="grid">
            <span className="truncate">{describe(last)}</span>
            <span className="text-muted-foreground wrap-anywhere">
              {`${last.by}, ${momentInside(last.createdAt.getTime())}`}
            </span>
          </span>
        ),
    },
  ];
  const filters: readonly Filter[] = [
    {
      name: "state",
      label: text.state,
      kind: "choice",
      takesOne: true,
      choices: siteStates.map((value) => ({ value, label: text.states[value] })),
    },
    ...(hasOrganizations
      ? [
          {
            name: "organization",
            label: text.organization,
            kind: "choice",
            takesOne: true,
            choices: organizations.map(({ id, name }) => ({ value: id, label: name })),
          } as const,
        ]
      : []),
  ];
  const add = { label: text.new, icon: <Plus aria-hidden />, link: <Link to="/sites/new" /> };
  if (!organizations.length)
    return (
      <Page title={text.title}>
        {notices}
        {canCreateOrganization ? (
          <Empty
            title={people.firstOrganization}
            action={{ label: people.toOrganizations, link: <Link to="/organizations" /> }}
          >
            {people.firstOrganizationWhy}
          </Empty>
        ) : (
          !notices.length && (
            <Empty title={people.inNoOrganization}>{people.inNoOrganizationWhy}</Empty>
          )
        )}
      </Page>
    );
  return (
    <Page title={text.title} {...(canCreateSite && { mainAction: add })}>
      {notices}
      {offers.map(({ name, from, organization, by }) => (
        <Notice
          key={name}
          tone="waiting"
          title={text.offer(name, organization)}
          actions={[{ label: text.look, link: <Link to="/sites/$name/take" params={{ name }} /> }]}
        >
          {text.offerWhy(by, from)}
        </Notice>
      ))}
      {isAdministrator && isFirst && (
        <Notice
          title={text.setUp}
          actions={[{ label: text.setUpLook, link: <Link to="/installation" /> }]}
        >
          {text.setUpWhy}
        </Notice>
      )}
      <DataTable
        label={text.title}
        rows={data?.items}
        total={data?.total}
        title={{
          name: "name",
          label: text.name,
          textOf: ({ name }) => name,
          linkTo: ({ name }) => <Link to="/sites/$name" params={{ name }} />,
        }}
        columns={columns}
        filters={filters}
        search={text.search}
        view={view}
        onView={(next) => {
          navigate({ search: toAddress(next), replace: true, resetScroll: false }).catch(
            reportError,
          );
        }}
        views={views}
        pages={pages(data?.nextCursor)}
        isLoading={pending}
        error={error}
        empty={{
          title: text.none,
          text: canCreateSite ? text.noneOwner : text.noneMember,
          ...(canCreateSite && { action: add }),
        }}
      />
    </Page>
  );
}
