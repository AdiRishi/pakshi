import {
  type Column,
  DataTable,
  type Filter,
  type ListView,
  Notice,
  openView,
  type SavedView,
  useCursorPages,
  useFormat,
} from "@repo/ui";
import { getRouteApi, Link } from "@tanstack/react-router";
import { Plus } from "lucide-react";
import { useQuery } from "pakshi/react";
import { useState } from "react";

import { useDeeds } from "../../deeds/words";
import { readSites } from "../../pages/sites";
import { askedStates } from "../../projects/states";
import { useWords } from "../../words";
import { useMe } from "../frame/frame";
import { Page } from "../frame/page";
import { State } from "./state";
import { words } from "./words";

const route = getRouteApi("/_app/sites/");
type Row = Awaited<ReturnType<typeof readSites>>["items"][number];

/** The first of the choices of a filter that takes one. */
const chosenIn = ({ filters }: ListView, name: string) => {
  const value = filters[name];
  return value && "choices" in value ? (value.choices[0] ?? null) : null;
};

export function Sites() {
  const text = useWords(words);
  const describe = useDeeds();
  const { momentInside } = useFormat();
  const { teams, hasTeams, waiting } = useMe();
  const { leads, offers } = route.useLoaderData();
  const isLead = teams.some((team) => team.isLead);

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
  const [view, setView] = useState<ListView>(() =>
    openView({ id: waiting ? "waiting" : "all", name: "", view: {} }),
  );
  const { cursor, pages } = useCursorPages(view);
  const state = chosenIn(view, "state");
  const { data, pending, error } = useQuery(readSites, {
    isWaiting: view.id === "waiting",
    search: view.search.trim() || null,
    team: chosenIn(view, "team"),
    state: askedStates.find((one) => one === state) ?? null,
    cursor,
  });

  const columns: readonly Column<Row>[] = [
    {
      name: "state",
      label: text.state,
      onPhone: "beside",
      cell: (row) => (
        <span className="grid gap-0.5 whitespace-normal md:w-48">
          <State state={row.state} />
          {row.why !== null && (
            <span className="text-muted-foreground line-clamp-2 wrap-anywhere">{row.why}</span>
          )}
          {[
            row.isRestoring && text.restoring,
            row.stoppedDomain !== null && text.stopped(row.stoppedDomain),
            row.cantPay && text.cantPay,
            row.needsOwner && text.noOwner,
          ].map(
            (remark) =>
              remark !== false && (
                <span key={remark} className="text-destructive wrap-anywhere">
                  {remark}
                </span>
              ),
          )}
        </span>
      ),
    },
    { name: "address", label: text.address, onPhone: "hidden", cell: ({ host }) => host },
    ...(hasTeams
      ? [
          {
            name: "team",
            label: text.team,
            onPhone: "hidden" as const,
            cell: ({ team }: Row) => team,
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
            <span className="text-muted-foreground wrap-anywhere">{last.by}</span>
            <span className="text-muted-foreground">{momentInside(last.createdAt.getTime())}</span>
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
      choices: askedStates.map((value) => ({ value, label: text.states[value] })),
    },
    ...(hasTeams
      ? [
          {
            name: "team",
            label: text.team,
            kind: "choice",
            takesOne: true,
            choices: teams.map(({ id, name }) => ({ value: id, label: name })),
          } as const,
        ]
      : []),
  ];
  const add = { label: text.new, icon: <Plus aria-hidden />, link: <Link to="/sites/new" /> };
  if (!teams.length)
    return (
      <Page title={text.title}>
        <Notice title={text.noTeam}>{text.noTeamWhy(leads.join(", "))}</Notice>
      </Page>
    );
  return (
    <Page title={text.title} {...(isLead && { mainAction: add })}>
      {offers.map(({ name, team, by }) => (
        <div key={name} className="mb-3">
          <Notice
            tone="waiting"
            title={text.offer(by, name, team)}
            actions={[
              { label: text.look, link: <Link to="/sites/$name/take" params={{ name }} /> },
            ]}
          >
            {text.offerWhy}
          </Notice>
        </div>
      ))}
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
        onView={setView}
        views={views}
        pages={pages(data?.nextCursor)}
        isLoading={pending}
        error={error}
        empty={{
          title: text.none,
          text: isLead ? text.noneLead : text.noneDeveloper,
          ...(isLead && { action: add }),
        }}
      />
    </Page>
  );
}
