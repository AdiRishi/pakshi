import { Loaded } from "@repo/ui";
import { useQuery } from "@tanstack/react-query";
import { getRouteApi } from "@tanstack/react-router";

import { NotFound } from "../shell/not-found.tsx";
import { letterQuery } from "./data.ts";
import { SentLetter } from "./sent-page.tsx";
import { WriteLetter } from "./write-page.tsx";

const route = getRouteApi("/studio/letters/$id");

/** A letter that somebody writes, or what became of it. */
export function LetterPage() {
  const { id } = route.useParams();
  const { new: isNew = false } = route.useSearch();
  const query = useQuery(letterQuery(id));
  return (
    <Loaded from={query}>
      {(letter) => {
        if (!letter && !isNew) return <NotFound />;
        if (!letter || letter.state.is === "draft")
          return <WriteLetter key={id} id={id} letter={letter} />;
        return <SentLetter key={id} letter={letter} />;
      }}
    </Loaded>
  );
}
