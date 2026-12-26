import {
  Button,
  type Column,
  DataTable,
  type ListView,
  Mark,
  openView,
  toast,
  useCursorPages,
  useFormat,
} from "@repo/ui";
import { useAction, useQuery } from "pakshi/react";
import { useEffect, useState } from "react";

import { compareReleases, goBack, readReleases } from "../../pages/site";
import { useWords } from "../../words";
import { orSay } from "../use-do";
import { useSite } from "./frame";
import { words } from "./words";

type Release = Awaited<ReturnType<typeof readReleases>>["items"][number];
/** So many files stand in a line. */
const shownFiles = 4;

export function Releases() {
  const { name, live, working, state } = useSite();
  const text = useWords(words);
  const { momentInside } = useFormat();
  const [view, setView] = useState<ListView>(() => openView({ id: "all", name: "", view: {} }));
  const { cursor, pages } = useCursorPages(view);
  const { data, pending, error } = useQuery(readReleases, { name, cursor });
  const isCompared = data?.isCompared ?? true;
  useEffect(() => {
    if (!isCompared) compareReleases({ name, cursor }).catch(console.error);
  }, [isCompared, name, cursor]);
  const { run } = useAction(goBack);
  const canChange = working === null && state !== "offline" && state !== "deleted";

  const columns: readonly Column<Release>[] = [
    {
      name: "what",
      label: text.what,
      isText: true,
      onPhone: "below",
      cell: (release) => <Story release={release} />,
    },
    {
      name: "who",
      label: text.who,
      onPhone: "below",
      cell: ({ by, deployKey }) =>
        deployKey === null ? (by ?? text.nobody) : text.withKey(by ?? "", deployKey),
    },
    {
      name: "when",
      label: text.when,
      onPhone: "beside",
      cell: ({ at }) => momentInside(at.getTime()),
    },
    {
      name: "back",
      label: text.back,
      onPhone: "below",
      cell: ({ number, canComeBack }) =>
        number === live?.release ? (
          <Mark tone="good">{text.live}</Mark>
        ) : (
          canComeBack && (
            <Button
              label={text.back}
              about={text.release(number)}
              isDisabled={!canChange}
              asks={{
                kind: "publish",
                question: text.backAsk(number),
                consequence: text.backWhy,
                confirm: text.back,
              }}
              onAction={async () => {
                await orSay(run)({ name, release: number });
                toast.success(text.backDone(number));
              }}
            />
          )
        ),
    },
  ];
  return (
    <DataTable
      label={text.releases}
      rows={data?.items}
      title={{
        name: "number",
        label: text.release(0).replace(/\s*0$/u, ""),
        textOf: ({ number }) => text.release(number),
      }}
      columns={columns}
      view={view}
      onView={setView}
      views={[{ id: "all", name: text.releases, view: {} }]}
      pages={pages(data?.nextCursor)}
      isLoading={pending}
      error={error}
      empty={{ title: text.noReleases, text: text.noReleasesWhy }}
    />
  );
}

/** What is different from the release before, as far as somebody can say. */
function Story({
  release: { number, backTo, changed, files, noStory },
}: {
  readonly release: Release;
}) {
  const text = useWords(words);
  if (backTo !== null) return text.wentBack(backTo);
  if (number === 1) return text.first;
  if (changed === null)
    return (
      <span className="text-muted-foreground">
        {noStory === null ? text.noStoryYet : text.noStory[noStory]}
      </span>
    );
  if (!changed) return text.nothing;
  const shown = files.slice(0, shownFiles).map(({ path, change }) => {
    const how = text.changes[change];
    return how ? `${path} (${how})` : path;
  });
  const rest = changed - shown.length;
  return (
    <span className="wrap-anywhere">
      {text.files(changed, shown.join(", "))}
      {rest > 0 && ` ${text.more(rest)}`}
    </span>
  );
}
