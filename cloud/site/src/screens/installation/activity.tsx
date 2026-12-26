import {
  type Column,
  DataTable,
  type ListView,
  openView,
  TextLink,
  useCursorPages,
  useFormat,
} from "@repo/ui";
import { Link } from "@tanstack/react-router";
import { useQuery } from "pakshi/react";
import { useState } from "react";

import { type DeedKind, deeds } from "../../deeds/kinds";
import { useDeeds } from "../../deeds/words";
import { readDeeds } from "../../pages/installation";
import { useWords } from "../../words";
import { Page } from "../frame/page";
import { words } from "./words";

type Line = Awaited<ReturnType<typeof readDeeds>>["items"][number];

export function Activity() {
  const text = useWords(words);
  const describe = useDeeds();
  const { momentInside } = useFormat();
  const all = { id: "all", name: text.everything, view: {} };
  const [view, setView] = useState<ListView>(() => openView(all));
  const { cursor, pages } = useCursorPages(view);
  const value = view.filters["what"];
  const chosen = value && "choices" in value ? value.choices[0] : undefined;
  const { data, pending, error } = useQuery(readDeeds, {
    by: view.search.trim() || null,
    site: null,
    what: deeds.find((one) => one === chosen) ?? null,
    cursor,
  });
  const kinds: Partial<Record<DeedKind, string>> = text.kinds;
  const columns: readonly Column<Line>[] = [
    {
      name: "who",
      label: text.who,
      onPhone: "below",
      cell: ({ by, deployKey }) => (deployKey === null ? by : text.withKey(by, deployKey)),
    },
    {
      name: "site",
      label: text.site,
      onPhone: "hidden",
      cell: ({ project }) =>
        project !== null && (
          <TextLink link={<Link to="/sites/$name" params={{ name: project }} />}>
            {project}
          </TextLink>
        ),
    },
    {
      name: "when",
      label: text.when,
      onPhone: "beside",
      cell: ({ at }) => momentInside(at.getTime()),
    },
  ];
  return (
    <Page title={text.activity}>
      <DataTable
        label={text.activity}
        rows={data?.items}
        title={{
          name: "what",
          label: text.what,
          textOf: describe,
        }}
        columns={columns}
        filters={[
          {
            name: "what",
            label: text.what,
            kind: "choice",
            takesOne: true,
            choices: Object.entries(kinds).map(([value, label]) => ({ value, label })),
          },
        ]}
        search={text.activitySearch}
        view={view}
        onView={setView}
        views={[all]}
        pages={pages(data?.nextCursor)}
        isLoading={pending}
        error={error}
        empty={{ title: text.noActivity }}
      />
    </Page>
  );
}
