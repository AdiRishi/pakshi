import { blockLabelOf, type FieldDefinition } from "@repo/definition";
import { isSafeLink, linkedPage } from "@repo/definition/wire";
import { TextLink } from "@repo/ui";
import type { ReactNode } from "react";

import { Anchor } from "../components/anchor.tsx";
import { useWords } from "../i18n/words.ts";
import type { Titles } from "./describe.ts";
import type { Line, Run } from "./lines.ts";
import { plainAddress } from "./lookalikes.ts";
import { Reference, ShowAll } from "./show.tsx";
import { words } from "./words.ts";

interface FormattedProps {
  /** Knows the site's own blocks in a formatted text. */
  field: FieldDefinition;
  lines: readonly Line[];
  titles: Titles;
}

/** A text with its formatting. Links say where they lead, and pictures what they show. */
export const Formatted = ({ field, lines, titles }: FormattedProps) => (
  <div className="grid gap-2 wrap-anywhere">
    {lines.map((line, place) => (
      <ShowLine key={place} field={field} line={line} titles={titles} />
    ))}
  </div>
);

function ShowLine({ field, line, titles }: Omit<FormattedProps, "lines"> & { line: Line }) {
  const text = useWords(words);
  switch (line.kind) {
    case "words": {
      const said = line.runs.map((run, place) => <ShowRun key={place} run={run} titles={titles} />);
      const { as, depth, number = 1 } = line;
      if (as === "paragraph") return <p className="whitespace-pre-line">{said}</p>;
      if (as === "quote")
        return <blockquote className="border-border border-s-2 ps-3">{said}</blockquote>;
      if (as === "bullet" || as === "number")
        return (
          <p style={{ paddingInlineStart: `${depth}rem` }}>
            <Kind>{as === "bullet" ? "•" : `${number}.`}</Kind>
            {said}
          </p>
        );
      return (
        <p className="font-semibold">
          <Kind>{as === "heading" ? text.heading : text.smallHeading}</Kind>
          {said}
        </p>
      );
    }
    case "rule":
      return <hr />;
    case "image":
      return line.image ? (
        <figure className="grid justify-items-start gap-1">
          <img src={line.image.url} alt="" className="bg-muted max-h-40 max-w-full" />
          <figcaption className="text-muted-foreground">
            {line.image.alt || text.notDescribed}
          </figcaption>
        </figure>
      ) : (
        <p className="text-muted-foreground">{text.noPicture}</p>
      );
    case "block": {
      if (field.kind !== "richText") return null;
      return (
        <div className="border-border border-s-2 ps-3">
          <p className="text-muted-foreground">{blockLabelOf(field, line.block)}</p>
          <ShowAll fields={field.blocks?.[line.block] ?? {}} values={line.values} titles={titles} />
        </div>
      );
    }
  }
}

/** Says in words what only the size or a sign would show. */
const Kind = ({ children }: { children: string }) => (
  <span className="text-muted-foreground me-2 text-xs font-normal">{children}</span>
);

function ShowRun({ run, titles }: { run: Run; titles: Titles }) {
  const { text, isBold, isItalic, href, isChanged } = run;
  let said: ReactNode = text;
  if (isItalic) said = <em>{said}</em>;
  if (isBold) said = <strong>{said}</strong>;
  const page = linkedPage(href ?? "");
  if (page)
    said = (
      <>
        {said}{" "}
        <span className="text-muted-foreground">
          (<Reference collection={page.collection} id={page.id} titles={titles} />)
        </span>
      </>
    );
  else if (href !== undefined)
    said = (
      <>
        {isSafeLink(href) ? (
          <TextLink link={<Anchor href={href} target="_blank" />}>{said}</TextLink>
        ) : (
          said
        )}{" "}
        <span className="text-muted-foreground">({plainAddress(href)})</span>
      </>
    );
  return isChanged ? <mark className="bg-warning/20 text-inherit">{said}</mark> : said;
}
