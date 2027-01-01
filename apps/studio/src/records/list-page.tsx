import {
  DataTable,
  download,
  Page,
  SelectField,
  type Action,
  type KeptView,
  type ListView,
} from "@repo/ui";
import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { getRouteApi, Link, useNavigate } from "@tanstack/react-router";
import { Download, Plus, Settings2, Trash2 } from "lucide-react";
import { useState } from "react";

import { api } from "../api.ts";
import { useWords } from "../i18n/words.ts";
import { stillThere, toAddress, toView, whereOf, withKnownColumns } from "../lists/address.ts";
import { recordingIn } from "../lists/field-columns.tsx";
import { LostFilters } from "../lists/lost-filters.tsx";
import { PlayingNow, usePlaying } from "../lists/playing.tsx";
import { TeamViews, useTeamViews } from "../lists/team-views.tsx";
import { useWhileHere } from "../lists/use-while-here.ts";
import { useKeepWay, useListPages } from "../lists/way.ts";
import { mostAtOnce } from "../many/use-send.ts";
import { useCan } from "../shell/me.ts";
import { NotFound } from "../shell/not-found.tsx";
import { useClock, useCollection, type Collection } from "../shell/site.ts";
import { useWaitingIn } from "../shell/waiting.ts";
import { AnswerPanel } from "./answer-panel.tsx";
import { useColumns, whatWaits, type Row } from "./columns.tsx";
import { canInList, recordsQuery } from "./data.ts";
import { reviewList, useFilters, useLists, type List } from "./filters.ts";
import { boardField, calendarFields, lookedAt, looksOf, type RecordsAddress } from "./look.ts";
import { useManyRecords } from "./many.tsx";
import { RecordsBoard } from "./records-board.tsx";
import { RecordsCalendar } from "./records-calendar.tsx";
import { words } from "./words.ts";

const route = getRouteApi("/studio/records/$collection/");
const pageSize = 50;

export function RecordsPage() {
  const { collection: name } = route.useParams();
  const collection = useCollection(name);
  if (collection?.made !== "records" && collection?.made !== "form") return <NotFound />;
  return (
    <TeamViews
      key={name}
      operation="records.list"
      collection={name}
      loadingPage={{ title: collection.label }}
    >
      {(team) => <Records team={team} collection={collection} />}
    </TeamViews>
  );
}

/** The list that opens first: what waits, or all of them if nothing does. */
function useFirstList({ name, todo, moderated }: Collection) {
  const counts = useWaitingIn(name);
  const isKnown = !(todo || moderated) || counts !== undefined;
  // It stays while somebody works through what waits, also when that was the last one.
  const [first, setFirst] = useState<string>();
  if (first === undefined && isKnown)
    setFirst(counts?.review ? reviewList : counts?.todo ? "waiting" : "all");
  return { first, counts };
}

function Records({ collection, team }: { collection: Collection; team: TeamViews }) {
  const text = useWords(words);
  const clock = useClock();
  const navigate = useNavigate();
  const whileHere = useWhileHere();
  const { name, label, made, can } = collection;
  const isForm = made === "form";
  const canSet = useCan()("settings.edit");
  const { first, counts } = useFirstList(collection);

  const search = route.useSearch();
  const canDelete = canInList(collection).delete;
  const isDeleted = canDelete && search.list === "deleted";
  const looks = looksOf(collection);
  const look = isDeleted
    ? "table"
    : (looks.find((one) => one === search.look) ?? looks[0] ?? "table");
  const isTable = look === "table";
  // A board has a column for each of its options, so nobody narrows it by them as well.
  const taken =
    look === "board" ? [boardField(collection)] : isTable ? [] : calendarFields(collection);
  const askedOf = (list: List, { search: words, filters, sort }: KeptView) =>
    ({
      collection: name,
      show: list.show,
      search: words.trim() || null,
      where: {
        ...list.where,
        ...whereOf(
          collection,
          Object.fromEntries(Object.entries(filters).filter(([field]) => !taken.includes(field))),
          clock,
        ),
      },
      orderBy: sort ? [[sort.by, sort.isDescending ? "desc" : "asc"] as const] : [],
    }) as const;
  const {
    lists: allLists,
    openOf,
    savingOf,
  } = useTeamViews({
    team,
    ...useLists(collection, counts, isDeleted),
    askedOf,
    countOf: async (question, signal) => {
      const input = { ...question, limit: 1, cursor: null, total: true };
      return (await api.call("records.list", input, { signal })).total ?? 0;
    },
  });
  const lists =
    look === "board" ? allLists.filter(({ id, canChange }) => canChange || id === "all") : allLists;
  const firstList = isTable ? (first ?? "all") : "all";
  const wanted: RecordsAddress = stillThere(search, collection, lists);
  const list = openOf(toView(wanted, firstList));
  const { isBroken } = list;
  const isForReview = list.show === "for_review";
  // Whatever else the address asks for, a list that lost a part of its question shows nothing.
  const asks: RecordsAddress = isBroken ? { list: list.id } : wanted;
  const view = toView(asks, firstList);
  const asked = askedOf(list, view);
  const { cursor, pages, chosenIn, position } = useListPages(name, view, asked);
  const shown = {
    enabled: isTable && !isBroken && (asks.list !== undefined || first !== undefined),
    placeholderData: keepPreviousData,
  };
  const firstPage = { ...asked, limit: pageSize, cursor: null, total: true };
  const { data: { total, seen } = {} } = useQuery({
    ...recordsQuery(firstPage),
    ...shown,
    select: ({ total, seen }) => ({ total: total ?? 0, seen: seen ?? "" }),
  });
  const query = useQuery({
    ...recordsQuery(cursor === null ? firstPage : { ...asked, limit: pageSize, cursor }),
    ...shown,
  });
  const rows = query.data?.items;

  const playing = usePlaying();
  const { title, columns, recordings } = useColumns({
    collection,
    titles: query.data?.titles ?? [],
    selected: view.columns,
    playing,
    isDeleted,
    isForReview,
  });
  const address = lookedAt(withKnownColumns(asks, columns), search);
  const linkTo = ({ id }: Pick<Row, "id">) =>
    isForm ? (
      <Link
        to="/records/$collection"
        params={{ collection: name }}
        search={{ ...address, open: id }}
      />
    ) : (
      <Link to="/records/$collection/$id" params={{ collection: name, id }} />
    );

  useKeepWay(
    position,
    address,
    !isTable ? [] : query.isPlaceholderData ? undefined : rows?.map(({ id }) => id),
  );

  const show = (next: ListView) => {
    whileHere(() =>
      navigate({
        to: "/records/$collection",
        params: { collection: name },
        search: lookedAt(toAddress(next), search),
        replace: true,
        resetScroll: false,
      }),
    );
  };
  const add: Action = {
    label: text.new,
    icon: <Plus aria-hidden />,
    link: <Link to="/records/$collection/new" params={{ collection: name }} />,
  };
  const more: Action[] = [
    {
      label: text.showDeleted,
      icon: <Trash2 aria-hidden />,
      link: (
        <Link
          to="/records/$collection"
          params={{ collection: name }}
          search={{ list: "deleted" }}
        />
      ),
    },
  ];
  const filters = useFilters(collection).filter((one) => !taken.includes(one.name));
  const lookAs = (next: Partial<RecordsAddress>) => {
    navigate({
      to: "/records/$collection",
      params: { collection: name },
      search: { ...address, ...next },
      replace: true,
    }).catch(reportError);
  };
  const onBoard = boardField(collection);
  const many = useManyRecords({
    collection,
    area: isForm ? "forms" : "records",
    asked,
    titles: query.data?.titles ?? [],
    rows: rows ?? [],
    isDeleted,
    canApprove:
      collection.moderated &&
      can.publish &&
      isForReview &&
      // A list never has the words of a recording, so somebody reads those on the page.
      !Object.values(collection.fields).some(({ kind }) => kind === "transcript") &&
      (asks.columns?.includes(whatWaits) ?? true),
  });

  return (
    <Page
      title={label}
      {...(can.create && { mainAction: add })}
      actions={[
        ...(can.changeQuestions || (isForm && canSet)
          ? [
              {
                label: text.settings,
                icon: <Settings2 aria-hidden />,
                link: <Link to="/records/$collection/settings" params={{ collection: name }} />,
              },
            ]
          : []),
        ...(isBroken
          ? []
          : [
              {
                // A calendar shows some days, and the file has all of them.
                label: look === "calendar" ? text.downloadAllDays : text.download,
                icon: <Download aria-hidden />,
                onAction: async () => {
                  const file = await api.call("records.export", asked);
                  download({ name: file.name, type: "text/csv", content: file.csv });
                },
              },
            ]),
      ]}
      more={canDelete ? [more] : []}
    >
      <LostFilters asked={search} known={wanted} />
      <DataTable
        label={label}
        rows={rows}
        total={total}
        seen={seen}
        title={{ ...title, linkTo }}
        columns={columns}
        filters={isDeleted ? [] : filters}
        search={text.search}
        chosenIn={chosenIn}
        view={toView(address, firstList)}
        look={
          looks.length > 1 && !isDeleted
            ? {
                choice: (
                  <SelectField
                    label={text.lookAs}
                    isLabelHidden
                    choices={looks.map((value) => ({ value, label: text.looks[value] }))}
                    value={look}
                    onChange={(next) => next && lookAs({ look: next })}
                  />
                ),
                ...(look === "board" &&
                  onBoard !== undefined && {
                    shown: (
                      <RecordsBoard
                        collection={collection}
                        field={onBoard}
                        asked={asked}
                        address={address}
                        linkTo={linkTo}
                      />
                    ),
                  }),
                ...(look === "calendar" && {
                  shown: (
                    <RecordsCalendar
                      collection={collection}
                      times={calendarFields(collection)}
                      asked={asked}
                      address={address}
                      onView={lookAs}
                      linkTo={linkTo}
                    />
                  ),
                }),
              }
            : undefined
        }
        onView={show}
        views={lists}
        {...(!isDeleted && savingOf(view))}
        {...(many.bulkActions && { bulkActions: many.bulkActions, mostAtOnce })}
        pages={pages(query.data?.nextCursor)}
        isLoading={query.isPlaceholderData}
        error={query.error}
        onRetry={async () => {
          await query.refetch();
        }}
        empty={{
          title: isForm ? text.noAnswers : text.none,
          text: isForm ? text.noAnswersWhy : can.create ? text.noneWhyCreate : text.noneWhy,
          ...(can.create && { action: add }),
        }}
      />
      {many.dialog}
      <PlayingNow
        playing={playing}
        recordings={(rows ?? []).flatMap((row) =>
          recordings.flatMap(({ name: column, label: what }) => {
            const file = recordingIn(row, column);
            if (!file) return [];
            const own = { row: row.id, column, file, label: what };
            return [{ ...own, title: title.textOf(row), opens: linkTo(row) }];
          }),
        )}
      />
      {isForm && (
        <AnswerPanel
          collection={collection}
          id={address.open}
          ids={rows?.map(({ id }) => id) ?? []}
          onOpen={(open) => {
            navigate({
              to: "/records/$collection",
              params: { collection: name },
              search: { ...address, open },
              replace: true,
            }).catch(reportError);
          }}
        />
      )}
    </Page>
  );
}
