import { DataTable, download, Page, useCursorPages, type Action, type ListView } from "@repo/ui";
import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { getRouteApi, Link, useNavigate } from "@tanstack/react-router";
import { Download, Plus, Settings2, Trash2 } from "lucide-react";
import { useEffect, useState } from "react";

import { api } from "../api.ts";
import { useWords } from "../i18n/words.ts";
import { stillThere, toAddress, toView, whereOf, withKnownColumns } from "../lists/address.ts";
import { recordingIn } from "../lists/field-columns.tsx";
import { PlayingNow, usePlaying } from "../lists/playing.tsx";
import { keepWay } from "../lists/way.ts";
import { NotFound } from "../shell/not-found.tsx";
import { useClock, useCollection, type Collection } from "../shell/site.ts";
import { useWaiting } from "../shell/waiting.ts";
import { AnswerPanel } from "./answer-panel.tsx";
import { useColumns, type Row } from "./columns.tsx";
import { recordsQuery } from "./data.ts";
import { useFilters, useLists } from "./filters.ts";
import { words } from "./words.ts";

const route = getRouteApi("/studio/records/$collection/");
const pageSize = 50;

export function RecordsPage() {
  const { collection: name } = route.useParams();
  const collection = useCollection(name);
  if (collection?.made !== "records" && collection?.made !== "form") return <NotFound />;
  return <Records key={name} collection={collection} />;
}

/** The list that opens first: what waits, or all of them if nothing does. */
function useFirstList({ name, todo }: Collection) {
  const count = useWaiting("collection", name);
  const isKnown = !todo || count !== undefined;
  // It stays while somebody works through what waits, also when that was the last one.
  const [first, setFirst] = useState<string>();
  if (first === undefined && isKnown) setFirst(count && todo ? "waiting" : "all");
  return { first, count };
}

function Records({ collection }: { collection: Collection }) {
  const text = useWords(words);
  const clock = useClock();
  const navigate = useNavigate();
  const { name, label, made, can } = collection;
  const isForm = made === "form";
  const { first, count } = useFirstList(collection);

  const search = route.useSearch();
  const isDeleted = can.delete && search.list === "deleted";
  const lists = useLists(collection, count, isDeleted);
  const asks = stillThere(search, collection, lists);
  const view = toView(asks, first ?? "all");
  const list = lists.find(({ id }) => id === view.id);
  const { cursor, pages } = useCursorPages(view);
  const asked = {
    collection: name,
    show: isDeleted ? "deleted" : "all",
    search: view.search.trim() || null,
    where: { ...list?.where, ...whereOf(collection, view.filters, clock) },
    orderBy: view.sort ? [[view.sort.by, view.sort.isDescending ? "desc" : "asc"] as const] : [],
  } as const;
  const query = useQuery({
    ...recordsQuery({ ...asked, limit: pageSize, cursor }),
    enabled: asks.list !== undefined || first !== undefined,
    placeholderData: keepPreviousData,
  });
  const rows = query.data?.items;

  const playing = usePlaying();
  const { title, columns, recordings } = useColumns({
    collection,
    titles: query.data?.titles ?? [],
    playing,
    isDeleted,
  });
  const address = withKnownColumns(asks, columns);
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

  useEffect(() => {
    if (rows) keepWay(name, { address, ids: rows.map(({ id }) => id) });
  }, [name, address, rows]);

  const show = (next: ListView) => {
    navigate({
      to: "/records/$collection",
      params: { collection: name },
      search: toAddress(next),
      replace: true,
    }).catch(reportError);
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
  const filters = useFilters(collection);

  return (
    <Page
      title={label}
      {...(can.create && { mainAction: add })}
      actions={[
        ...(can.changeQuestions
          ? [
              {
                label: text.settings,
                icon: <Settings2 aria-hidden />,
                link: <Link to="/records/$collection/settings" params={{ collection: name }} />,
              },
            ]
          : []),
        {
          label: text.download,
          icon: <Download aria-hidden />,
          onAction: async () => {
            const file = await api.call("records.export", asked);
            download({ name: file.name, type: "text/csv", content: file.csv });
          },
        },
      ]}
      more={can.delete ? [more] : []}
    >
      <DataTable
        label={label}
        rows={rows}
        title={{ ...title, linkTo }}
        columns={columns}
        filters={isDeleted ? [] : filters}
        search={text.search}
        view={toView(address, first ?? "all")}
        onView={show}
        views={lists}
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
