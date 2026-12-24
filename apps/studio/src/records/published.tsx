import { useQueries, useQuery } from "@tanstack/react-query";
import { Fragment, type ReactNode } from "react";
import { useTranslation } from "react-i18next";

import { can, contentQuery } from "../api.ts";
import { Loading, LoadFailed } from "../components/states.tsx";
import { ConfigProvider, entryQuery, useConfig } from "../content/data.ts";
import { EntryTitle } from "../content/entry-title.tsx";
import { ReferenceField } from "../content/reference-field.tsx";
import { ScopeProvider, useScope, type ReferenceFieldProps } from "../content/scope.ts";
import { useLocale } from "../i18n/index.ts";
import { useSession } from "../session.ts";

/** Published entries belong to Content, which has its own languages and permissions. */
function useContentConfig() {
  const session = useSession();
  return useQuery({
    ...contentQuery,
    enabled: can(session, "content.edit", "content.publish"),
  });
}

function useContentLocale() {
  const locale = useLocale();
  const { locales, defaultLocale } = useConfig();
  return locales.includes(locale) ? locale : defaultLocale;
}

export function PublishedReference(props: ReferenceFieldProps) {
  const { t } = useTranslation();
  const { data: config, fetchStatus, isError, error, refetch } = useContentConfig();
  if (config) {
    return (
      <ConfigProvider value={config}>
        <Picker {...props} />
      </ConfigProvider>
    );
  }
  if (isError) return <LoadFailed error={error} retry={() => refetch()} />;
  if (fetchStatus !== "idle") return <Loading rows={1} />;
  return (
    <p className="text-muted wrap-anywhere">
      {props.input.value.join(", ")} {t("records.needsContent")}
    </p>
  );
}

function Picker(props: ReferenceFieldProps) {
  const scope = useScope();
  const locale = useContentLocale();
  return (
    <ScopeProvider value={{ ...scope, locale }}>
      <ReferenceField {...props} />
    </ScopeProvider>
  );
}

interface PublishedTitlesProps {
  collection: string;
  ids: readonly string[];
}

/** Shows the IDs until the titles arrive, and to staff who can't read Content. */
export function PublishedTitles(props: PublishedTitlesProps) {
  const { data: config } = useContentConfig();
  if (!config) return props.ids.join(", ");
  return (
    <ConfigProvider value={config}>
      <Titles {...props} />
    </ConfigProvider>
  );
}

function Titles({ collection, ids }: PublishedTitlesProps): ReactNode {
  const locale = useContentLocale();
  const drafts = useQueries({ queries: ids.map((id) => entryQuery(collection, id, locale)) });
  return drafts.map(({ data: draft }, index) => (
    <Fragment key={ids[index]}>
      {index > 0 && ", "}
      {draft ? <EntryTitle draft={draft} /> : ids[index]}
    </Fragment>
  ));
}
