import { Board, Page } from "@repo/ui";
import { useState } from "react";

import { enquiries, type Enquiries, type Enquiry } from "../data/school.ts";
import { PageLink } from "../link.tsx";

const columns = [
  { id: "new", name: "New" },
  { id: "trial", name: "Trial lesson" },
  { id: "offered", name: "Place offered" },
  { id: "joined", name: "Joined" },
] as const;

export function BoardPage() {
  const [lists, setLists] = useState<Enquiries>(enquiries);
  return (
    <Page title="Enquiries" mainAction={{ label: "Add enquiry", onAction: () => {} }}>
      <Board
        label="Enquiries"
        columns={columns.map(({ id, name }) => ({
          id,
          name,
          cards: lists[id],
          ...(id === "offered" && {
            asks: ({ name }: Enquiry) => ({
              kind: "send" as const,
              question: `Offer a place to ${name}?`,
              consequence: `${name} gets an email with the terms and a link to accept.`,
              confirm: "Send the offer",
            }),
          }),
        }))}
        titleOf={({ name }) => name}
        linkTo={({ id }) => <PageLink to={`/board/${id}`} />}
        onMove={({ id, to, index }) => {
          const card = Object.values(lists)
            .flat()
            .find((one) => one.id === id);
          if (!card) return;
          const placed = columns.map((column) => {
            const others = lists[column.id].filter((one) => one !== card);
            return [column.id, column.id === to ? others.toSpliced(index, 0, card) : others];
          });
          setLists({ ...lists, ...Object.fromEntries(placed) });
        }}
      >
        {({ wants, since }) => (
          <>
            <p>{wants}</p>
            <p className="text-muted-foreground text-xs">{since}</p>
          </>
        )}
      </Board>
    </Page>
  );
}
