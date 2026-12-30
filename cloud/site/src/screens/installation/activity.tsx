import { type Column, DataTable, TextLink, useCursorPages, useFormat } from "@repo/ui";
import { getRouteApi } from "@tanstack/react-router";
import { useQuery } from "pakshi/react";

import { deedAreas } from "../../deeds/kinds";
import { useDeeds } from "../../deeds/words";
import { readDeeds } from "../../pages/installation";
import { useWords } from "../../words";
import { useMe, useSiteLink } from "../frame/frame";
import { chosenIn, toAddress, toView } from "../frame/list-view";
import { Page } from "../frame/page";
import { words } from "./words";

const route = getRouteApi("/_app/activity");
type Line = Awaited<ReturnType<typeof readDeeds>>["items"][number];

export function Activity() {
  const text = useWords(words);
  const linkTo = useSiteLink();
  const describe = useDeeds();
  const { momentInside } = useFormat();
  const all = { id: "all", name: text.everything, view: {} };
  const { organizations, hasOrganizations } = useMe();
  const navigate = route.useNavigate();
  const view = toView(route.useSearch(), all.id);
  const { cursor, pages } = useCursorPages(view);
  const area = chosenIn(view, "area");
  const { data, pending, error } = useQuery(readDeeds, {
    search: view.search.trim() || null,
    area: deedAreas.find((one) => one === area) ?? null,
    organization: chosenIn(view, "organization"),
    cursor,
  });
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
      cell: ({ project }) => {
        if (project === null) return null;
        const link = linkTo(project);
        return link ? <TextLink link={link}>{project}</TextLink> : project;
      },
    },
    {
      name: "when",
      label: text.when,
      onPhone: "beside",
      cell: ({ at }) => momentInside(at.getTime()),
    },
  ];
  return (
    <Page title={text.activity} facts={text.activityWhy}>
      {/* The line is all that there is about it, so it is never cut off. */}
      <div className="[&_tbody_th]:wrap-anywhere [&_tbody_th]:whitespace-normal">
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
              name: "area",
              label: text.area,
              kind: "choice",
              takesOne: true,
              choices: deedAreas.map((value) => ({ value, label: text.areas[value] })),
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
          ]}
          search={text.activitySearch}
          view={view}
          onView={(next) => {
            navigate({ search: toAddress(next), replace: true, resetScroll: false }).catch(
              reportError,
            );
          }}
          views={[all]}
          pages={pages(data?.nextCursor)}
          isLoading={pending}
          error={error}
          empty={{ title: text.noActivity }}
        />
      </div>
    </Page>
  );
}
