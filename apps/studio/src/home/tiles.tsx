import { StaffRefusal } from "@repo/staff-client";
import { Figure, Figures, useFormat } from "@repo/ui";
import { Link, type LinkProps } from "@tanstack/react-router";

import { api, type Answer } from "../api.ts";
import { useWords } from "../i18n/words.ts";
import { useReportResult } from "../reports/result.ts";
import { useMe } from "../shell/me.ts";
import { useSite, type Site } from "../shell/site.ts";
import { words } from "./words.ts";

/** A long amount still fits. */
const mostInLine = 3;

/** The site's own numbers, in lines that are as long as each other. */
export function Tiles() {
  const { tiles } = useSite();
  if (!tiles.length) return null;
  const size = Math.ceil(tiles.length / Math.ceil(tiles.length / mostInLine));
  const lines = Array.from({ length: Math.ceil(tiles.length / size) }, (_, line) =>
    tiles.slice(line * size, (line + 1) * size),
  );
  return (
    <div className="grid gap-4">
      {lines.map((line) => (
        <Figures key={line[0]?.name}>
          {line.map((tile) => (
            <Tile key={tile.name} {...tile} />
          ))}
        </Figures>
      ))}
    </div>
  );
}

/** Each asks for itself, so that a slow one or a broken one doesn't stop the others. */
function Tile({ name, label }: Site["tiles"][number]) {
  const text = useWords(words);
  const site = useSite();
  const { number, money } = useFormat();
  const { id, role, accessRevision } = useMe();
  const { data, error } = useReportResult(
    {
      queryKey: ["tiles.run", name, site.address, id, role.id, accessRevision],
      queryFn: () => api.call("tiles.run", { name }),
      staleTime: 60_000,
    },
    accessRevision !== undefined,
  );
  if (!data)
    return (
      <Figure label={label} value={error ? undefined : "…"}>
        {error && (
          <p className="text-destructive">
            {error instanceof StaffRefusal ? error.message : text.tileFails}
          </p>
        )}
      </Figure>
    );
  const { value, to } = data;
  const written = value instanceof Object ? value.$money && money(...value.$money) : number(value);
  // An amount that isn't for them.
  if (written === null) return null;
  const link = to && linkOf(to, site);
  return <Figure label={label} value={written} {...(link && { link: <Link {...link} /> })} />;
}

type Target = NonNullable<Answer<"tiles.run">["to"]>;

function linkOf(to: Target, { collections }: Site): LinkProps | undefined {
  if ("page" in to) return { to: "/own/$page", params: { page: to.page } };
  if ("report" in to) return { to: "/reports/$report", params: { report: to.report } };
  const collection = collections.find(({ name }) => name === to.collection);
  if (!collection) return undefined;
  const filters = Object.fromEntries(
    Object.entries(to.where).map(([name, one]) => [name, { choices: [one].flat().map(String) }]),
  );
  const isContent = collection.made === "content" || collection.made === "single";
  return {
    to: isContent ? "/content/$collection" : "/records/$collection",
    params: { collection: collection.name },
    search: {
      // The site's code counts what visitors see, and all records. A list can open with less or more.
      list: isContent ? "published" : "all",
      ...(Object.keys(filters).length > 0 && { filters }),
    },
  };
}
