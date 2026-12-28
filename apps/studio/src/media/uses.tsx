import { LinkList, Mark, type Tone } from "@repo/ui";
import { Link } from "@tanstack/react-router";
import type { ReactNode } from "react";

import type { Answer } from "../api.ts";
import { useWords } from "../i18n/words.ts";
import { useSite } from "../shell/site.ts";
import { words } from "./words.ts";

type Use = Answer<"media.open">["uses"][number];

const tones: Record<Use["state"], Tone> = {
  online: "good",
  planned: "waiting",
  draft: "neutral",
  deleted: "neutral",
};

interface UsesProps {
  label: string;
  uses: readonly Use[];
  /** Keeps what somebody is doing here, and opens the pages beside it. */
  isBeside?: boolean;
  /** More about a page, such as how it describes the picture. */
  more?: (use: Use) => ReactNode;
}

/** The pages that have a file, with whether visitors see them. */
export function Uses({ label, uses, isBeside = false, more }: UsesProps) {
  const text = useWords(words);
  const { collections } = useSite();
  const target = isBeside ? { target: "_blank" } : {};
  return (
    <LinkList
      label={label}
      rows={uses.map((use) => {
        const { collection, id, state } = use;
        const title = use.title || text.untitled;
        const kind = collections.find(({ name }) => name === collection)?.label;
        return {
          id: `${collection} ${id}`,
          label: title,
          link:
            state === "deleted" ? (
              <Link
                to="/content/$collection"
                params={{ collection }}
                search={{ list: "deleted" }}
                {...target}
              />
            ) : (
              <Link to="/content/$collection/$id" params={{ collection, id }} {...target} />
            ),
          detail: (
            <>
              {kind !== title && <span className="block">{kind}</span>}
              {more?.(use)}
            </>
          ),
          end: <Mark tone={tones[state]}>{text.states[state]}</Mark>,
        };
      })}
    />
  );
}
