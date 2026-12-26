import { Figure, Figures, useFormat } from "@repo/ui";
import { useQuery } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";

import { ask, type Answer } from "../api.ts";
import { useWords } from "../i18n/words.ts";
import { linkToPlace } from "../shell/places.ts";
import { useSite, type Site } from "../shell/site.ts";
import { words } from "./words.ts";

const mostInLine = 4;

/** The site's own numbers, in lines that are as long as each other. */
export function Tiles() {
  const { tiles } = useSite();
  if (!tiles.length) return null;
  const size = Math.ceil(tiles.length / Math.ceil(tiles.length / mostInLine));
  const lines = Array.from({ length: Math.ceil(tiles.length / size) }, (_, line) =>
    tiles.slice(line * size, (line + 1) * size),
  );
  return (
    <div className="grid lg:col-span-2">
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
  const { data, isError } = useQuery({ ...ask("tiles.run", { name }), staleTime: 60_000 });
  if (!data)
    return (
      <Figure label={label} value="…">
        {isError && <p className="text-destructive">{text.tileFails}</p>}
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

function linkOf(to: Target, site: Site) {
  if ("report" in to)
    return site.reports.some(({ name }) => name === to.report)
      ? ({ to: "/reports/$report", params: { report: to.report } } as const)
      : undefined;
  const link = linkToPlace({ place: "list", collection: to.collection }, site);
  const filters = Object.fromEntries(
    Object.entries(to.where).map(([name, one]) => [name, { choices: [one].flat().map(String) }]),
  );
  return link && (Object.keys(filters).length ? { ...link, search: { filters } } : link);
}
