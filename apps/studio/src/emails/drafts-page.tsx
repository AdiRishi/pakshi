import { DataTable, useFormat, type ListView } from "@repo/ui";
import { useQuery } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { SquarePen } from "lucide-react";
import { useState } from "react";

import { ask, type Question } from "../api.ts";
import { useWords } from "../i18n/words.ts";
import { toView } from "../lists/address.ts";
import { usePageNames } from "../shell/menu.tsx";
import { Page } from "../shell/page.tsx";
import { useSiteLanguageName } from "../shell/site.ts";
import { words } from "./words.ts";

export function DraftsPage() {
  const text = useWords(words);
  const { emails } = usePageNames();
  const languageName = useSiteLanguageName();
  const { moment } = useFormat();
  const [view, setView] = useState<ListView>(toView({}, "all"));
  const [pages, setPages] = useState<Question<"email.drafts">[]>([]);
  const query = useQuery({ ...ask("email.drafts", pages.at(-1) ?? {}), staleTime: 0, gcTime: 0 });
  const last = query.data?.length === 100 && query.data.at(-1);
  return (
    <Page
      title={text.drafts}
      facts={text.shared}
      back={{ label: emails, link: <Link to="/emails" /> }}
      mainAction={{
        label: text.compose,
        icon: <SquarePen aria-hidden />,
        link: <Link to="/emails/drafts/$id" params={{ id: "new" }} />,
      }}
    >
      <DataTable
        label={text.drafts}
        rows={query.data}
        title={{
          name: "subject",
          label: text.places.subject,
          textOf: (row) => row.subject || text.untitled,
          linkTo: ({ id }) => <Link to="/emails/drafts/$id" params={{ id }} />,
        }}
        columns={[
          {
            name: "language",
            label: text.language,
            onPhone: "beside",
            cell: (row) => languageName(row.language),
          },
          {
            name: "updated",
            label: text.changedAt,
            onPhone: "below",
            cell: (row) => moment(row.updatedAt),
          },
        ]}
        views={[]}
        view={view}
        onView={setView}
        pages={{
          onPrevious: pages.length ? () => setPages(pages.slice(0, -1)) : undefined,
          onNext: last
            ? () => setPages([...pages, { before: { updatedAt: last.updatedAt, id: last.id } }])
            : undefined,
        }}
        error={query.error}
        onRetry={async () => {
          await query.refetch();
        }}
        empty={{ title: text.noDrafts }}
      />
    </Page>
  );
}
